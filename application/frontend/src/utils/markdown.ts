/** The text of an answer, cut into its pieces: titles, lists inside lists, tables, code, formulas; and a line of it into words, links and
 *  signs. It is read while it is still being written, so everything may be without its end. No page here: it can be tried alone (qa/ai_text.mjs). */

export type Align = 'left' | 'center' | 'right' | null;
/** `done` for the things of a list to tick off. */
export interface Item { done: boolean | null; blocks: Block[] }
export type Block =
  | { kind: 'code'; language: string; code: string; incomplete: boolean }
  | { kind: 'math'; expr: string }
  | { kind: 'rule' }
  | { kind: 'title'; level: number; text: string }
  | { kind: 'table'; head: string[]; align: Align[]; rows: string[][] }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'list'; ordered: boolean; start: number; items: Item[] }
  | { kind: 'text'; text: string };

const FENCE = /^(\s*)(`{3,}|~{3,})\s*\{?\.?([^\s`~{}]*)[^`]*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const TITLE = /^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const ITEM = /^(\s*)([-*+•]|\d{1,9}[.)])(\s+)(\S.*)$/;
const LINE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const MATH = /^\s*(\$\$|\\\[)/;

const wide = (s: string): number => [...s].reduce((n, c) => n + (c === '\t' ? 4 - (n % 4) : 1), 0);
const indent = (line: string): number => wide(/^\s*/.exec(line)![0]);
/** Takes up to `n` columns of space off the front of a line. */
const shift = (line: string, n: number): string => { let i = 0, at = 0; while (at < n && /[ \t]/.test(line[i] ?? '')) { at += line[i] === '\t' ? 4 - (at % 4) : 1; i += 1; } return ' '.repeat(Math.max(0, at - n)) + line.slice(i); };

const isTable = (lines: string[], i: number): boolean => !!lines[i]?.includes('|') && !!lines[i + 1]?.includes('|') && LINE.test(lines[i + 1]);
/** The cells of a row. A bar inside `code` is part of it, if the row has the right number of cells like that. */
function cells(line: string, many?: number): string[] {
  const cut = (inCode: boolean): string[] => {
    const out = ['']; let code = false; const s = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === '\\' && s[i + 1] === '|') { out[out.length - 1] += '|'; i += 1; continue; }
      if (inCode && s[i] === '`') code = !code;
      if (s[i] === '|' && !code) out.push(''); else out[out.length - 1] += s[i];
    }
    return out.map((c) => c.trim());
  };
  const plain = cut(false); if (many === undefined || plain.length === many) return plain;
  const coded = cut(true); return coded.length === many ? coded : plain;
}

/** What begins here, that a paragraph must make room for. A number begins a list in the middle of a text only if it is 1: "born in\n1946. Then…" is a text. */
const begins = (lines: string[], i: number): boolean => {
  const item = ITEM.exec(lines[i]);
  return FENCE.test(lines[i]) || RULE.test(lines[i]) || TITLE.test(lines[i]) || QUOTE.test(lines[i]) || MATH.test(lines[i]) || isTable(lines, i) || (!!item && (!/\d/.test(item[2]) || parseInt(item[2], 10) === 1));
};

export function blocksOf(source: string): Block[] {
  return read(source.replace(/\r\n?/g, '\n').split('\n'), 0);
}

function read(lines: string[], deep: number): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const [, space, mark, language] = fence, end = new RegExp(`^\\s*${mark[0]}{${mark.length},}\\s*$`), code: string[] = [], off = wide(space);
      let closed = false;
      for (i += 1; i < lines.length; i += 1) { if (end.test(lines[i])) { closed = true; i += 1; break; } code.push(shift(lines[i], off)); }
      out.push({ kind: 'code', language, code: code.join('\n'), incomplete: !closed }); continue;
    }

    const math = MATH.exec(line);
    if (math) {
      const close = math[1] === '$$' ? '$$' : '\\]', body: string[] = []; let rest = line.trim().slice(2), after = '';
      for (;;) {
        const at = rest.indexOf(close); if (at >= 0) { body.push(rest.slice(0, at)); after = rest.slice(at + 2); i += 1; break; }
        body.push(rest); i += 1; if (i >= lines.length) break; rest = lines[i];
      }
      if (body.join('').trim()) out.push({ kind: 'math', expr: body.join('\n').trim() });
      if (after.trim() && !/^[.,;:]$/.test(after.trim())) { i -= 1; lines = [...lines.slice(0, i), after, ...lines.slice(i + 1)]; }
      continue;
    }

    if (RULE.test(line)) { out.push({ kind: 'rule' }); i += 1; continue; }

    const title = TITLE.exec(line);
    if (title) { out.push({ kind: 'title', level: title[1].length, text: title[2] }); i += 1; continue; }

    if (isTable(lines, i)) {
      const head = cells(line), align = cells(lines[i + 1]).map((c): Align => (/^:.*:$/.test(c) ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null)), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i += 1) rows.push(cells(lines[i], head.length));
      out.push({ kind: 'table', head, align, rows }); continue;
    }

    if (QUOTE.test(line)) {
      const inside: string[] = [];
      for (; i < lines.length && (QUOTE.test(lines[i]) || (lines[i].trim() && !begins(lines, i))); i += 1) inside.push(lines[i].replace(QUOTE, ''));
      out.push({ kind: 'quote', blocks: deep > 12 ? [{ kind: 'text', text: inside.join('\n') }] : read(inside, deep + 1) }); continue;
    }

    const item = ITEM.exec(line);
    if (item && deep <= 12) {
      const base = indent(line), ordered = /\d/.test(item[2]), same = (l: string) => { const m = ITEM.exec(l); return !!m && indent(l) <= base + 1 && /\d/.test(m[2]) === ordered && !RULE.test(l); };
      const list: Block = { kind: 'list', ordered, start: ordered ? parseInt(item[2], 10) : 1, items: [] };
      while (i < lines.length && same(lines[i])) {
        const [, space, mark, gap, text] = ITEM.exec(lines[i])!, off = wide(space) + mark.length + Math.min(4, wide(gap)), inside = [text];
        for (i += 1; i < lines.length; i += 1) {
          const l = lines[i];
          if (!l.trim()) {
            // An empty line belongs to it only if what comes after does too.
            let k = i + 1; while (k < lines.length && !lines[k].trim()) k += 1;
            if (k < lines.length && !same(lines[k]) && (indent(lines[k]) >= off || (indent(lines[k]) > base + 1 && ITEM.test(lines[k])))) { inside.push(''); continue; }
            break;
          }
          if (same(l)) break;
          // AIs put what belongs to a point two or three spaces further, whatever the length of its number.
          if (indent(l) > base + 1 || (inside.at(-1)!.trim() && !begins(lines, i) && !ITEM.test(l))) { inside.push(shift(l, Math.min(off, Math.max(indent(l) >= off ? off : indent(l), 0)))); continue; }
          break;
        }
        const tick = /^\[([ xX])\]\s+/.exec(inside[0]); if (tick) inside[0] = inside[0].slice(tick[0].length);
        list.items.push({ done: tick ? tick[1] !== ' ' : null, blocks: read(inside, deep + 1) });
        // Points with an empty line between one and the next are still one list.
        let k = i; while (k < lines.length && !lines[k].trim()) k += 1; if (k < lines.length && same(lines[k])) i = k;
      }
      out.push(list); continue;
    }

    const text = [line.trim()];
    for (i += 1; i < lines.length && lines[i].trim() && !begins(lines, i); i += 1) text.push(lines[i].trimStart());
    out.push({ kind: 'text', text: text.join('\n') });
  }
  return out;
}

export type Inline =
  | { t: 'text' | 'code' | 'math'; s: string }
  | { t: 'br' }
  | { t: 'link'; href: string | null; kids: Inline[] }
  | { t: 'b' | 'i' | 'del' | 'sub' | 'sup' | 'mark'; kids: Inline[] };

/** Only an address of the web or of the mail: never javascript:, never a file. */
const safe = (url: string): string | null => (/^(?:https?:\/\/|mailto:)/i.test(url.trim()) ? url.trim() : null);
/** "$5 and the other 10$" are prices, not a formula. */
const isPrice = (s: string): boolean => !/[\\^_=+<>]/.test(s) && s.split(/\s+/).some((w) => /^\p{L}{3,}$/u.test(w) && !/^(sin|cos|tan|log|exp|lim|max|min|mod|det|arg)$/.test(w));
const TAGS: Record<string, 'b' | 'i' | 'del' | 'sub' | 'sup' | 'mark'> = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'i', s: 'del', del: 'del', sub: 'sub', sup: 'sup', mark: 'mark' };

const INLINE = [
  /\\\((.+?)\\\)/.source, // 1 formula \( … \)
  /\$(?![\s$])([^$\n]*?[^\s$\\])\$(?![\d$])/.source, // 2 formula $ … $
  /(?<tick>`+)(?!`)([\s\S]*?[^`])\k<tick>(?!`)/.source, // 3, 4 code
  /\\([\\`*_{}[\]()#+.!|~>$<&-])/.source, // 5 a sign that is only a sign
  /!?\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/.source, // 6, 7 link
  /<(https?:\/\/[^\s<>]+)>/.source, // 8 address between < >
  /(?<![\w/@])(https?:\/\/(?:[^\s<>()[\]*`|"]|\([^\s<>()]*\))*[^\s<>()[\]*`|".,;:!?'’»…])/.source, // 9 address in the text
  /\*\*\*(?!\s)([\s\S]+?)(?<!\s)\*\*\*/.source, // 10 bold and italic
  /\*\*(?!\s)([\s\S]+?)(?<!\s)\*\*(?!\*)/.source, // 11 bold
  /(?<!\w)__(?!\s)([\s\S]+?)(?<!\s)__(?!\w)/.source, // 12 bold
  /~~(?!\s)([\s\S]+?)(?<!\s)~~/.source, // 13 crossed out
  /\*(?![\s*])([^*\n]+?)(?<!\s)\*(?!\*)/.source, // 14 italic
  /(?<!\w)_(?![\s_])([^_\n]+?)(?<!\s)_(?!\w)/.source, // 15 italic
  /<br\s*\/?>/.source, // new line
  /<(?<tag>b|strong|i|em|u|s|del|sub|sup|mark)>([\s\S]*?)<\/\k<tag>>/.source, // 16, 17 the few tags AIs write
].join('|');

export function inlineOf(source: string, deep = 0): Inline[] {
  const out: Inline[] = [], text = (s: string) => { const last = out.at(-1); if (!s) return; if (last?.t === 'text') last.s += s; else out.push({ t: 'text', s }); };
  if (deep > 8) return [{ t: 'text', s: source }];
  const within = (s: string) => inlineOf(s, deep + 1);
  const next = new RegExp(INLINE, 'giu');
  let at = 0;
  for (let m = next.exec(source); m; m = next.exec(source)) {
    text(source.slice(at, m.index)); at = m.index + m[0].length;
    if (m[1] !== undefined) out.push({ t: 'math', s: m[1] });
    else if (m[2] !== undefined) { if (isPrice(m[2])) { text('$'); at = next.lastIndex = m.index + 1; continue; } out.push({ t: 'math', s: m[2] }); }
    else if (m[4] !== undefined) out.push({ t: 'code', s: m[4].replace(/^ (?=.*\S)(.*) $/s, '$1') });
    else if (m[5] !== undefined) text(m[5]);
    else if (m[7] !== undefined) { const href = safe(m[7]); out.push({ t: 'link', href, kids: m[6] ? within(m[6]) : [{ t: 'text', s: m[7] }] }); }
    else if (m[8] ?? m[9]) out.push({ t: 'link', href: safe(m[8] ?? m[9]), kids: [{ t: 'text', s: m[8] ?? m[9] }] });
    else if (m[10] !== undefined) out.push({ t: 'b', kids: [{ t: 'i', kids: within(m[10]) }] });
    else if ((m[11] ?? m[12]) !== undefined) out.push({ t: 'b', kids: within(m[11] ?? m[12]) });
    else if (m[13] !== undefined) out.push({ t: 'del', kids: within(m[13]) });
    else if ((m[14] ?? m[15]) !== undefined) out.push({ t: 'i', kids: within(m[14] ?? m[15]) });
    else if (m[16] !== undefined) out.push({ t: TAGS[m[16].toLowerCase()], kids: within(m[17]) });
    else out.push({ t: 'br' });
  }
  text(source.slice(at));
  return out;
}

/** The words alone, without their signs: for a chart, a file, a screen reader. */
export const plainOf = (source: string): string => {
  const say = (all: Inline[]): string => all.map((x) => (x.t === 'br' ? ' ' : 'kids' in x ? say(x.kids) : x.s)).join('');
  return say(inlineOf(source));
};

/** The numbers of a column, if it is one that can be drawn: all of them numbers, all in the same unit. In "3,5" the comma is that of who writes
 *  so, and in "1,250" it may be that of the thousands: what the whole column does says which it is. */
export function numbersOf(column: string[]): number[] | null {
  const parts = column.map((c) => /^([-+−–]?)\s*([$€£]?)\s*(\d[\d.,'’\u00a0\u202f ]*\d|\d)\s*(.{0,12})$/u.exec(plainOf(c).trim()));
  if (!parts.length || parts.some((p) => !p)) return null;
  const units = parts.map((p) => (p![2] + p![4].trim().toLowerCase())), scale = { k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>;
  const scaled = units.every((u) => !u || u in scale) && units.some((u) => u in scale);
  if (!scaled && new Set(units).size > 1) return null;
  const raw = parts.map((p) => p![3].replace(/['’\u00a0\u202f ]/g, ''));
  const decimal = (sign: '.' | ',', other: '.' | ',') => raw.some((r) => { const i = r.lastIndexOf(sign); return i >= 0 && (r.split(sign).length === 2 && (r.length - i - 1 !== 3 || /^0/.test(r))) && r.lastIndexOf(other) < i; });
  const comma = decimal(',', '.'), dot = decimal('.', ','); if (comma && dot) return null;
  const out = raw.map((r, i) => {
    const n = Number(comma ? r.replace(/\./g, '').replace(',', '.') : dot ? r.replace(/,/g, '') : r.replace(/[.,]/g, ''));
    return n * (parts[i]![1] && parts[i]![1] !== '+' ? -1 : 1) * (scaled ? scale[units[i]] ?? 1 : 1);
  });
  return out.every(Number.isFinite) ? out : null;
}
