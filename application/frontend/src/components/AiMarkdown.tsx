/** The answers of NEXUS AI as text: titles, lists, tables, formulas, code to copy, save and try. What the text says is read by utils/markdown.ts;
 *  here it is only drawn. While an answer is being written only the piece that grows is drawn again. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Check, ChevronDown, ChevronRight, Copy, Download, ExternalLink, Play, ShieldAlert, ShieldCheck, Table as TableIcon, Terminal } from 'lucide-react';
import { GlassButton, GlassModal, StatusBadge } from './GlassUI';
import { copyTextToClipboard } from '../api/client';
import { AiWidget, checkedBy, isWidget, parseWidget } from './AiWidgets';
import { blocksOf, inlineOf, numbersOf, plainOf, type Block, type Inline } from '../utils/markdown';
import { mathOf, type MathNode } from '../utils/latex';
import '../styles/widgets.css';
import '../styles/answer.css';

interface Tools {
  onSaveSnippet: (code: string, language: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

/** True for a moment after a copy that worked. */
function useCopied(): [boolean, (text: string) => Promise<boolean>] {
  const [done, setDone] = useState(false), timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [done, async (text) => {
    const ok = await copyTextToClipboard(text).catch(() => false);
    window.clearTimeout(timer.current); setDone(ok); if (ok) timer.current = window.setTimeout(() => setDone(false), 1800);
    return ok;
  }];
}

/* ---- words ---- */

function drawMath(n: MathNode, key?: React.Key): React.ReactElement {
  const { class: className, ...at } = n.at ?? {};
  return React.createElement(n.tag, { key, className, ...at }, n.text ?? n.kids?.map(drawMath));
}
const Formula = React.memo(function Formula({ src, block = false }: { src: string; block?: boolean }) {
  const drawn = useMemo(() => { try { return drawMath(mathOf(src, block)); } catch { return null; } }, [src, block]);
  return drawn ?? <code>{src}</code>;
});

const drawInline = (all: Inline[]): React.ReactNode[] => all.map((x, i) => {
  switch (x.t) {
    case 'text': return x.s;
    case 'code': return <code key={i}>{x.s}</code>;
    case 'math': return <Formula key={i} src={x.s} />;
    case 'br': return <br key={i} />;
    case 'link': return x.href ? <a key={i} href={x.href} target="_blank" rel="noopener noreferrer">{drawInline(x.kids)}<ExternalLink aria-hidden="true" /></a> : <React.Fragment key={i}>{drawInline(x.kids)}</React.Fragment>;
    case 'b': return <strong key={i}>{drawInline(x.kids)}</strong>;
    case 'i': return <em key={i}>{drawInline(x.kids)}</em>;
    case 'del': return <del key={i}>{drawInline(x.kids)}</del>;
    case 'sub': return <sub key={i}>{drawInline(x.kids)}</sub>;
    case 'sup': return <sup key={i}>{drawInline(x.kids)}</sup>;
    default: return <mark key={i}>{drawInline(x.kids)}</mark>;
  }
});
const Words = React.memo(function Words({ s }: { s: string }) { return <>{drawInline(inlineOf(s))}</>; });

/* ---- code ---- */

const KEYWORDS = new Set(`const let var function return async await import from export default interface type class extends implements new if else for while do match switch case break continue try catch finally throw
  fn pub struct enum impl trait use mod mut ref where def elif lambda with as yield pass raise in is not and or True False None true false null undefined this self static public private protected void int float double
  char bool string final package namespace using func go defer chan map range then fi done echo end begin SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE JOIN LEFT INNER ON GROUP ORDER BY CREATE TABLE AND OR NOT NULL`.split(/\s+/));
/** How each language begins a note. Without this "npm i --save" and "#ff8800" were notes too. */
const HASH = /^(py|python|sh|bash|zsh|shell|console|ps1?|powershell|ya?ml|toml|rb|ruby|r|perl|make|makefile|docker(file)?|nginx|ini|conf|env|elixir|julia)$/i, DASH = /^(sql|mysql|pgsql|postgres(ql)?|sqlite|lua|haskell|hs|ada)$/i, MARKUP = /^(html?|xml|svg|vue|markdown|md)$/i;
const noteOf = (language: string): string => (HASH.test(language) ? '(?<![^\\s;])#.*$' : DASH.test(language) ? '--.*$' : MARKUP.test(language) ? '<!--.*?(?:-->|$)' : language ? '(?<!:)//.*$|/\\*.*?(?:\\*/|$)' : '(?<!:)//.*$|^\\s*#\\s.*$');

function paint(line: string, note: string): React.ReactNode {
  const parts: React.ReactNode[] = [], re = new RegExp(`(${note})|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(?<![\\w.])(\\d[\\d_]*(?:\\.\\d+)?)\\b|\\b([A-Za-z_]\\w*)\\b`, 'g');
  let last = 0;
  for (const m of line.matchAll(re)) {
    const kind = m[1] ? 'note' : m[2] ? 'text' : m[3] ? 'number' : KEYWORDS.has(m[4]) ? 'word' : null; if (!kind) continue;
    if (m.index > last) parts.push(line.slice(last, m.index));
    parts.push(<span key={m.index} data-ink={kind}>{m[0]}</span>); last = m.index + m[0].length;
  }
  parts.push(line.slice(last)); return parts;
}

const Code: React.FC<{ language: string; code: string; incomplete: boolean } & Tools> = ({ language, code, incomplete, onSaveSnippet, onNotify }) => {
  const [copied, copy] = useCopied(), [saving, setSaving] = useState(false), [folded, setFolded] = useState(false), [asking, setAsking] = useState(false), [trying, setTrying] = useState(false);
  const lines = useMemo(() => code.split('\n'), [code]), note = noteOf(language), name = language ? language.toUpperCase() : 'CODE';
  const runs = /^(js|javascript)$/i.test(language) ? 'js' : /^(html|svg)$/i.test(language) ? 'html' : null;
  const drawn = useMemo(() => lines.map((l, i) => <div key={i} className="am-line"><span aria-hidden="true">{i + 1}</span><span>{paint(l, note)}{i < lines.length - 1 ? '\n' : ''}</span></div>), [lines, note]);
  const save = async () => {
    setSaving(true);
    try { await onSaveSnippet(code, language); onNotify('Saved in Downloads, NEXUS, AI-Snippets.', 'success'); } catch (e) { onNotify(e instanceof Error ? e.message : 'The code could not be saved.', 'error'); }
    setSaving(false);
  };
  return (
    <div data-testid="ai-code-block" className="am-code nexus-code-surface">
      <div className="am-bar nexus-code-header">
        <button type="button" className="am-fold" data-testid="ai-code-collapse-btn" aria-expanded={!folded} title={folded ? 'Show the code' : 'Fold the code'} onClick={() => setFolded(!folded)}>
          {folded ? <ChevronRight /> : <ChevronDown />}<Terminal /><b>{name}</b>
        </button>
        <span className="am-many ai-code-lines">{lines.length} {lines.length === 1 ? 'line' : 'lines'}</span>
        {incomplete && <StatusBadge label="Writing…" tone="accent" pulse />}
        <span className="am-do">
          <button type="button" data-testid="ai-code-copy-btn" title="Copy the code" onClick={() => void copy(code).then((ok) => { if (!ok) onNotify('The clipboard cannot be used now.', 'error'); })}>{copied ? <Check data-done /> : <Copy />}<span>{copied ? 'Copied' : 'Copy'}</span></button>
          <button type="button" data-testid="ai-code-save-btn" title="Save the code in Downloads" disabled={saving || incomplete} onClick={() => void save()}><Download /><span>Save</span></button>
          {runs && !incomplete && <button type="button" data-testid="ai-code-run-btn" title="Try it in a closed page, without network" onClick={() => setAsking(true)}><Play /><span>Try it</span></button>}
        </span>
      </div>
      {folded
        ? <button type="button" className="am-folded" onClick={() => setFolded(false)}><span>{lines[0].trim() || '…'}</span><i>Show {lines.length} {lines.length === 1 ? 'line' : 'lines'}</i></button>
        : <pre><code>{drawn}</code></pre>}

      <GlassModal open={asking} title="Try this code?" subtitle="It was written by an AI: read it before you try it." onClose={() => setAsking(false)} maxWidth="max-w-md">
        <div className="space-y-4">
          <p className="am-warn tone-warning-badge"><ShieldAlert /><span>It runs in a closed page: <strong>no network, no files, nothing of NEXUS</strong>. It stops by itself after three seconds.</span></p>
          <div className="flex justify-end gap-2">
            <GlassButton variant="ghost" onClick={() => setAsking(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" testId="ai-code-confirm-run-btn" icon={<Play className="w-3.5 h-3.5" />} onClick={() => { setAsking(false); setTrying(true); }}>Try it</GlassButton>
          </div>
        </div>
      </GlassModal>
      <GlassModal open={trying} title="What it does" subtitle="In a closed page, without network" onClose={() => setTrying(false)} maxWidth="max-w-2xl">
        {runs === 'js' ? <Tried code={code} /> : <iframe title="Preview" sandbox="allow-scripts" srcDoc={closedPage(code)} className="w-full h-80 rounded-xl nexus-code-surface" />}
      </GlassModal>
    </div>
  );
};
/** A page of its own: no network, no way out. */
const closedPage = (code: string): string => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'unsafe-inline';"><style>body{margin:0;padding:12px;font-family:system-ui,sans-serif;background:#fff;color:#111}</style></head><body>${code}</body></html>`;

/** Runs the code in sandbox.html (a page with rules of its own: this one never runs what is written in it) and shows what it says, for three seconds. */
const Tried: React.FC<{ code: string }> = ({ code }) => {
  const [said, setSaid] = useState<{ level: string; text: string }[]>([]), [state, setState] = useState<'running' | 'done' | 'stopped'>('running');
  const [token] = useState(() => `nx_run_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`), frame = useRef<HTMLIFrameElement>(null);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let sent = false, done = false;
    const hear = (e: MessageEvent) => {
      const d = e.data as { token?: string; kind?: string; level?: string; text?: string } | null; if (!d || d.token !== token || e.source !== frame.current?.contentWindow) return;
      if (d.kind === 'log') setSaid((all) => (all.length < 100 ? [...all, { level: String(d.level || 'info'), text: String(d.text ?? '') }] : all));
      else if (d.kind === 'done') { done = true; setState('done'); } else if (d.kind === 'ready' && !sent) { sent = true; frame.current?.contentWindow?.postMessage({ token, kind: 'run', code }, '*'); }
    };
    window.addEventListener('message', hear);
    // What has finished may still have something to say later (a timer): it is heard until the end, and then closed without a word.
    const end = window.setTimeout(() => { setOpen(false); if (!done) setState('stopped'); }, 3000);
    return () => { window.removeEventListener('message', hear); window.clearTimeout(end); };
  }, [code, token]);
  return (
    <>
      {open && <iframe ref={frame} tabIndex={-1} aria-hidden="true" title="Closed page" sandbox="allow-scripts" className="hidden" src={`/sandbox.html?token=${encodeURIComponent(token)}`} />}
      <div data-testid="ai-sandbox-console" className="am-said nexus-code-surface">
        {said.map((l, i) => <div key={i} data-level={l.level}>{l.text}</div>)}
        {!said.length && state !== 'stopped' && <div data-level="quiet">{state === 'running' ? 'Running…' : 'It finished without writing anything.'}</div>}
        {state === 'stopped' && <div data-level="warn">Stopped: it did not finish in three seconds.</div>}
      </div>
    </>
  );
};

/* ---- tables ---- */

const Grid: React.FC<{ head: string[]; align: (string | null)[]; rows: string[][] }> = ({ head, align, rows }) => {
  const [chart, setChart] = useState(false), [copied, copy] = useCopied();
  /** The first column that is all numbers of the same kind. */
  const drawn = useMemo(() => {
    for (let c = 1; c < head.length && rows.length > 1; c += 1) { const n = numbersOf(rows.map((r) => r[c] ?? '')); if (n) return { c, n, most: Math.max(...n.map(Math.abs), 1e-9) }; }
    return null;
  }, [head, rows]);
  const csv = () => [head, ...rows].map((r) => head.map((_, i) => `"${plainOf(r[i] ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  return (
    <div data-testid="ai-markdown-table" className="am-table solid-surface-subtle">
      <div className="am-bar">
        <span className="am-many">{rows.length} {rows.length === 1 ? 'row' : 'rows'}</span>
        <span className="am-do">
          {drawn && <button type="button" data-testid="ai-table-chart-toggle" aria-pressed={chart} title={chart ? 'Show the table' : 'Show a chart'} onClick={() => setChart(!chart)}>{chart ? <TableIcon /> : <BarChart3 />}<span>{chart ? 'Table' : 'Chart'}</span></button>}
          <button type="button" title="Copy the table for a spreadsheet" onClick={() => void copy(csv())}>{copied ? <Check data-done /> : <Copy />}<span>{copied ? 'Copied' : 'CSV'}</span></button>
        </span>
      </div>
      {chart && drawn ? (
        <div data-testid="ai-grounded-chart" className="am-chart">
          <p><span><Words s={head[0]} /></span><span><Words s={head[drawn.c]} /></span></p>
          {rows.map((r, i) => <div key={i}><span><Words s={r[0] || `${i + 1}`} /></span><b><Words s={r[drawn.c]} /></b><i data-below={drawn.n[i] < 0 || undefined} style={{ '--w': `${Math.max(drawn.n[i] ? 1.5 : 0, (Math.abs(drawn.n[i]) / drawn.most) * 100)}%` } as React.CSSProperties} /></div>)}
        </div>
      ) : (
        <div className="am-wide">
          <table>
            <thead><tr>{head.map((h, i) => <th key={i} data-to={align[i] ?? undefined}><Words s={h} /></th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>{head.map((_, k) => <td key={k} data-to={align[k] ?? undefined}><Words s={r[k] ?? ''} /></td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/* ---- the pieces ---- */

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
type PieceProps = { b: Block; next?: Block; verified: string[] } & Tools;

/** The title over what NEXUS adds to an answer that said something else, or left it out (omnibrain_verifier.rs). */
const OWN = /^(?:Checked by NEXUS|Controllato da NEXUS)$/;

/** The same in the conversations of older versions ("### Verified Unit Conversion", with its points): shown as checked only if a result of this answer
 *  says the same thing. A model that only writes the word gets a title like any other. */
const CHECKED = /^(?:(?:Byte-)?Verified|Static Code Audit|Native Optical|Hardware Thermal)\b/i;
export const isChecked = (b: Block, next: Block | undefined, verified: string[]): next is Extract<Block, { kind: 'list' }> =>
  b.kind === 'title' && b.level >= 3 && CHECKED.test(b.text) && next?.kind === 'list' && !next.ordered && next.items.some((it) => it.blocks.some((x) => x.kind === 'text' && [...x.text.matchAll(/`([^`]+)`|\*\*([^*`]+)\*\*(?!:)/g)].some((m) => checkedBy(verified, (m[1] ?? m[2]).trim()))));

const Piece: React.FC<PieceProps> = React.memo(function Piece({ b, next, verified, ...tools }) {
  switch (b.kind) {
    case 'code': {
      if (isWidget(b.language)) {
        if (b.incomplete) return <div className="aw aw-wait" data-testid="ai-widget-drawing" aria-label="Drawing" />;
        const value = parseWidget(b.language, b.code); if (value) return <AiWidget lang={b.language.toLowerCase() as never} value={value} verified={verified} />;
      }
      return <Code language={b.language} code={b.code} incomplete={b.incomplete} {...tools} />;
    }
    case 'math': return <div className="am-math"><Formula src={b.expr} block /></div>;
    case 'rule': return <hr />;
    case 'title': {
      if (isChecked(b, next, verified)) return <div data-testid="ai-verified-callout" className="am-checked"><p><ShieldCheck /><b><Words s={b.text.replace(/^(?:Byte-)?Verified /i, '')} /></b><span className="tone-success-badge">Checked</span></p><Pieces all={[next]} verified={verified} {...tools} /></div>;
      const H = `h${Math.min(6, b.level + 2)}` as 'h3'; return <H data-level={b.level}><Words s={b.text} /></H>;
    }
    case 'table': return <Grid head={b.head} align={b.align} rows={b.rows} />;
    case 'quote': return <blockquote><Pieces all={b.blocks} verified={verified} {...tools} /></blockquote>;
    case 'list': {
      const items = b.items.map((it, i) => <li key={i} data-done={it.done ?? undefined}>{it.done !== null && <span className="am-tick" role="img" aria-label={it.done ? 'Done' : 'To do'}>{it.done && <Check />}</span>}<Pieces all={it.blocks} verified={verified} {...tools} /></li>);
      return b.ordered ? <ol start={b.start}>{items}</ol> : <ul>{items}</ul>;
    }
    default: return <p><Words s={b.text} /></p>;
  }
}, (a, z) => same(a.b, z.b) && same(a.next, z.next) && same(a.verified, z.verified));

const Pieces: React.FC<{ all: Block[]; verified: string[] } & Tools> = ({ all, ...rest }) => (
  <>{all.map((b, i) => (i > 0 && isChecked(all[i - 1], b, rest.verified) ? null : <Piece key={i} b={b} next={b.kind === 'title' ? all[i + 1] : undefined} {...rest} />))}</>
);

const NONE: string[] = [];
export const AiMarkdown: React.FC<{ content: string; /** summaries of the verified tool results of this answer, for the "checked" marks */ verified?: string[]; /** NEXUS put something right at the end */ corrected?: boolean } & Tools> = React.memo(({ content, verified = NONE, corrected = false, onSaveSnippet, onNotify }) => {
  const all = useMemo(() => blocksOf(content), [content]);
  // Only when NEXUS says that it added something: a model can write these words too.
  const own = corrected ? all.map((b) => b.kind === 'title' && OWN.test(b.text)).lastIndexOf(true) : -1, title = all[own];
  // The pieces keep these for as long as they live, and always call the ones of now.
  const now = useRef({ onSaveSnippet, onNotify }); now.current = { onSaveSnippet, onNotify };
  const [tools] = useState<Tools>(() => ({ onSaveSnippet: (code, l) => now.current.onSaveSnippet(code, l), onNotify: (m, t) => now.current.onNotify(m, t) }));
  if (title?.kind !== 'title') return <div className="am"><Pieces all={all} verified={verified} {...tools} /></div>;
  return (
    <div className="am">
      <Pieces all={all.slice(0, all[own - 1]?.kind === 'rule' ? own - 1 : own)} verified={verified} {...tools} />
      <div data-testid="ai-verified-callout" className="am-checked"><p><ShieldCheck /><b>{title.text}</b></p><div><Pieces all={all.slice(own + 1)} verified={verified} {...tools} /></div></div>
    </div>
  );
});
