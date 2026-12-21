// Writes documentation/CODE_MAP.md: every source file with its size and what it is,
// and every command of the engine with the files of the page that call it.
// The first part of that file is written by hand in scripts/codemap-intro.md.
// Run by `./nexus map`, and by `./nexus check`, so the map is never older than the code.
import fs from 'fs';
import { fileURLToPath } from 'node:url';
import path from 'path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const read = (p) => fs.readFileSync(p, 'utf8');

const PLACES = [
  ['Page: start, shell, routing', 'application/frontend/src', { depth: 0 }],
  ['Page: talking to the engine', 'application/frontend/src/api'],
  ['Page: the tools (one file per page, parts in a folder of the same name)', 'application/frontend/src/modules'],
  ['Page: shared pieces', 'application/frontend/src/components'],
  ['Page: Dynamic Island', 'application/frontend/src/island'],
  ['Page: state shared by several pages', 'application/frontend/src/state'],
  ['Page: themes', 'application/frontend/src/theme'],
  ['Page: styles', 'application/frontend/src/styles'],
  ['Page: texts and data', 'application/frontend/src/content'],
  ['Page: types of what the engine sends', 'application/frontend/src/types'],
  ['Page: small helpers', 'application/frontend/src/utils'],
  ['Page: living scenes of the Home', 'application/frontend/src/livingArt'],
  ['Engine (Rust): all the work', 'application/backend/nexus-core/src'],
  ['Program (Rust): local server and Windows window', 'application/backend/nexus-host/src'],
  ['Tests in a real browser', 'qa', { depth: 0 }],
  ['Scripts', 'scripts'],
  ['GitHub: checks, exe, release', '.github/workflows'],
];
const KINDS = /\.(tsx?|css|rs|mjs|js|sh|py|ya?ml|nsi)$/;

const walk = (dir, depth) => {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth !== 0 && !/node_modules|target|web-bundle/.test(e.name)) out.push(...walk(p, depth === undefined ? undefined : depth - 1)); }
    else if (KINDS.test(e.name) && !/\.d\.ts$|^tmp_/.test(e.name)) out.push(p);
  }
  return out;
};

/** The first thing the file says about itself, in one sentence. */
const about = (file, text) => {
  const lines = text.split('\n').slice(0, 220);
  const blocks = [];
  let cur = null;
  const push = () => { if (cur?.length) blocks.push(cur.join(' ')); cur = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const t = l.trim();
    if (/^#!|eslint|@ts-|prettier|SPDX|^\/\/\s*@/.test(t)) continue;
    const m = /^(\/\/\/|\/\/!|\/\/|#)\s?(.*)$/.exec(t);
    // In Rust only the comment about the whole file (`//!`) says what the file is.
    if (m && file.endsWith('.rs') && m[1] !== '//!') { push(); continue; }
    if (m && (l.startsWith('/') || l.startsWith('#')) && !/^#\[|^#!\[|^#include|^#define/.test(t)) { (cur ??= []).push(m[2]); continue; }
    if (/^\/\*\*?/.test(t) && !l.startsWith(' ')) {
      push(); const body = [];
      for (let k = i; k < lines.length; k++) { body.push(lines[k].replace(/^\s*(\/\*\*?|\*\/|\*)\s?/, '').replace(/\*\/\s*$/, '')); if (lines[k].includes('*/')) { i = k; break; } }
      blocks.push(body.join(' '));
      continue;
    }
    push();
  }
  push();
  const clean = (s) => s.replace(/^[`\w.]*`?\s+[-—]\s+/, '').replace(/^[-—]\s+/, '').replace(/[=\-*]{4,}/g, ' ').replace(/\br\d+[a-z]?:?\s*/gi, '').replace(/\s+/g, ' ').trim();
  for (const b of blocks.map(clean)) {
    if (b.length < 12 || /^(use |import |mod )/.test(b)) continue;
    const first = /^(.{12,220}?[.!?])(\s|$)/.exec(b)?.[1] ?? b.slice(0, 200);
    return first.replace(/\|/g, '/');
  }
  const names = [...text.matchAll(/^export (?:default )?(?:async )?(?:const|function|class|interface|type|enum) (\w+)|^pub (?:async )?(?:fn|struct|enum|trait) (\w+)|^\s*"([a-z_]+)" *=>/gm)].map((m) => m[1] || m[2] || m[3]);
  if (names.length) return `Has: ${[...new Set(names)].slice(0, 6).join(', ')}`;
  if (/\.css$/.test(file)) { const c = [...text.matchAll(/^\.([a-z][\w-]*)/gm)].map((m) => m[1]); if (c.length) return `Classes: .${[...new Set(c)].slice(0, 5).join(', .')}`; }
  return /^qa\//.test(rel(file)) ? 'Helper of the tests' : '';
};

let md = read(path.join(ROOT, 'scripts/codemap-intro.md')).trimEnd() + '\n\n';
let total = 0, count = 0;
const files = [];
md += '## 6. Every file\n\nWritten by `scripts/codemap.mjs` from the code itself: the sentence is the first comment of the file. Lines are a hint of how long it is to read.\n';
for (const [title, dir, opt = {}] of PLACES) {
  const list = walk(path.join(ROOT, dir), opt.depth);
  if (!list.length) continue;
  md += `\n### ${title}\n\n\`${dir}/\`\n\n| File | Lines | What it is |\n|---|---:|---|\n`;
  for (const f of list) {
    const text = read(f); const n = text.split('\n').length; total += n; count++; files.push(f);
    md += `| \`${rel(f).slice(dir.length + 1)}\` | ${n} | ${about(f, text)} |\n`;
  }
}

// Commands: from `dispatch` in lib.rs, then who calls them on the page.
const lib = read(path.join(ROOT, 'application/backend/nexus-core/src/lib.rs'));
const cmds = [...new Set([...lib.slice(lib.indexOf('fn dispatch')).matchAll(/^ {12}("[a-z_0-9]+"(?: \| "[a-z_0-9]+")*) =>/gm)].flatMap((m) => m[1].replace(/"/g, '').split(' | ')))];
const pageFiles = files.filter((f) => /frontend\/src\/.*\.tsx?$/.test(rel(f)));
const callers = new Map(cmds.map((c) => [c, []]));
for (const f of pageFiles) {
  const t = read(f);
  for (const c of cmds) if (t.includes(`'${c}'`) || t.includes(`"${c}"`)) callers.get(c).push(rel(f).replace('application/frontend/src/', ''));
}
const groups = new Map();
for (const c of cmds) { const g = c.split('_')[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); }
md += `\n## 7. Every command of the engine\n\nThe page calls \`nexusRpc('command', { … })\` (\`api/client.ts\`); the engine answers in \`dispatch\`, in \`nexus-core/src/lib.rs\`. Search \`"command" =>\` there to find the code. ${cmds.length} commands.\n\nBesides \`/api/rpc\`, the program has its own addresses in \`nexus-host/src/main.rs\`: \`/api/ai/chat/stream\` and \`/api/ai/pull/stream\` (answers of NEXUS AI word by word), \`/api/upload\`, \`/api/file\`, \`/api/ws\` (live events), \`/capture\` and \`/api/browser-capture\` (the browser button), \`/api/live/hls\` and \`/api/live/logo\` (NEXUS LIVE).\n\n| Command | Called from (page) |\n|---|---|\n`;
for (const [, list] of [...groups].sort()) for (const c of list) md += `| \`${c}\` | ${callers.get(c).map((x) => `\`${x}\``).join(', ') || 'not called by name: built at run time, or for tests and other programs'} |\n`;
md += `\n---\n\n${count} files, ${total.toLocaleString('en')} lines. Made from the code of version ${JSON.parse(read(path.join(ROOT, 'application/frontend/package.json'))).version.replace(/^1\.0\./, '1.0.0.')}.\n`;

const out = path.join(ROOT, 'documentation/CODE_MAP.md');
const before = fs.existsSync(out) ? read(out) : '';
if (before !== md) fs.writeFileSync(out, md);
console.log(`CODE_MAP.md: ${count} files, ${cmds.length} commands${before === md ? ' (no change)' : ''}`);
