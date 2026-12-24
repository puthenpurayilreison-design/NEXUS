/** The answers of NEXUS AI as text: headings, lists, tables, code with copy and save. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Play,
  ShieldAlert,
  ShieldCheck,
  Table as TableIcon,
  Terminal,
} from 'lucide-react';
import { GlassButton, GlassModal, StatusBadge } from './GlassUI';
import { copyTextToClipboard } from '../api/client';
import { AiWidget, isWidget, parseWidget } from './AiWidgets';
import '../styles/widgets.css';

interface CodeActionProps {
  onSaveSnippet: (code: string, language: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const LATEX_SYMBOLS: Record<string, string> = {
  '\\alpha': 'α',
  '\\beta': 'β',
  '\\gamma': 'γ',
  '\\delta': 'δ',
  '\\epsilon': 'ε',
  '\\theta': 'θ',
  '\\lambda': 'λ',
  '\\mu': 'μ',
  '\\pi': 'π',
  '\\sigma': 'σ',
  '\\tau': 'τ',
  '\\phi': 'φ',
  '\\omega': 'ω',
  '\\Delta': 'Δ',
  '\\Sigma': 'Σ',
  '\\Omega': 'Ω',
  '\\infty': '∞',
  '\\approx': '≈',
  '\\neq': '≠',
  '\\leq': '≤',
  '\\le': '≤',
  '\\geq': '≥',
  '\\ge': '≥',
  '\\pm': '±',
  '\\times': '×',
  '\\cdot': '·',
  '\\div': '÷',
  '\\sqrt': '√',
  '\\sum': '∑',
  '\\prod': '∏',
  '\\int': '∫',
  '\\partial': '∂',
  '\\nabla': '∇',
  '\\rightarrow': '→',
  '\\to': '→',
  '\\Rightarrow': '⇒',
  '\\leftarrow': '←',
  '\\leftrightarrow': '↔',
  '\\in': '∈',
  '\\notin': '∉',
  '\\subset': '⊂',
  '\\subseteq': '⊆',
  '\\cup': '∪',
  '\\cap': '∩',
  '\\forall': '∀',
  '\\exists': '∃',
};

function formatMathExpression(raw: string): string {
  let out = raw.trim();
  // \frac{a}{b} -> (a)/(b)
  out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1) / ($2)');
  out = out.replace(/\\text\{([^{}]+)\}/g, '$1');
  for (const [k, v] of Object.entries(LATEX_SYMBOLS)) {
    out = out.split(k).join(v);
  }
  return out;
}

const CODE_KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'return',
  'async',
  'await',
  'import',
  'from',
  'export',
  'default',
  'interface',
  'type',
  'class',
  'extends',
  'new',
  'if',
  'else',
  'for',
  'while',
  'match',
  'switch',
  'case',
  'break',
  'continue',
  'try',
  'catch',
  'finally',
  'throw',
  'fn',
  'pub',
  'struct',
  'enum',
  'impl',
  'trait',
  'use',
  'mod',
  'mut',
  'ref',
  'where',
  'def',
  'elif',
  'lambda',
  'with',
  'as',
  'yield',
  'True',
  'False',
  'None',
  'true',
  'false',
  'null',
  'undefined',
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'UPDATE',
  'DELETE',
  'JOIN',
  'CREATE',
  'TABLE',
]);

function highlightCodeLine(line: string, lineIdx: number): React.ReactNode {
  // Lightweight, deterministic, zero-XSS syntax tokenizer
  const tokenRegex =
    /(\/\/.*$|#.*$|--.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_][A-Za-z0-9_]*)\b/g;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const [full, comment, strLit, numLit, ident] = match;
    const key = `${lineIdx}_${match.index}`;
    if (comment) {
      parts.push(
        <span key={key} className="text-[var(--text-muted)] italic">
          {comment}
        </span>
      );
    } else if (strLit) {
      parts.push(
        <span key={key} className="text-emerald-400">
          {strLit}
        </span>
      );
    } else if (numLit) {
      parts.push(
        <span key={key} className="text-amber-300">
          {numLit}
        </span>
      );
    } else if (ident && CODE_KEYWORDS.has(ident)) {
      parts.push(
        <span key={key} className="text-sky-400 font-semibold">
          {ident}
        </span>
      );
    } else {
      parts.push(full);
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts.length > 0 ? parts : line;
}

function isSandboxRunnableLanguage(lang: string): 'js' | 'html' | null {
  const clean = lang.trim().toLowerCase();
  if (clean === 'js' || clean === 'javascript') return 'js';
  if (clean === 'html' || clean === 'svg') return 'html';
  return null;
}

const CodeBlockView: React.FC<
  {
    language: string;
    code: string;
    incomplete?: boolean;
  } & CodeActionProps
> = ({ language, code, incomplete = false, onSaveSnippet, onNotify }) => {
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [confirmRunOpen, setConfirmRunOpen] = useState(false);
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [jsLogs, setJsLogs] = useState<{ level: string; text: string }[]>([]);
  const [jsRunning, setJsRunning] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const codeSentRef = useRef(false);
  const copyCodeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyCodeTimerRef.current !== null) {
        window.clearTimeout(copyCodeTimerRef.current);
      }
    };
  }, []);

  const runnableKind = isSandboxRunnableLanguage(language);
  const displayLang = language.trim() ? language.trim().toUpperCase() : 'CODE';

  const handleCopy = async () => {
    try {
      const ok = await copyTextToClipboard(code);
      if (!ok) throw new Error('clipboard unavailable');
      setCopied(true);
      onNotify('Copied code block to clipboard.', 'info');
      if (copyCodeTimerRef.current !== null) {
        window.clearTimeout(copyCodeTimerRef.current);
      }
      copyCodeTimerRef.current = window.setTimeout(() => {
        copyCodeTimerRef.current = null;
        setCopied(false);
      }, 1800);
    } catch {
      onNotify('Unable to access clipboard.', 'error');
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveSnippet(code, language);
      onNotify('Saved code snippet to Downloads/NEXUS/AI-Snippets.', 'success');
    } catch (e: unknown) {
      onNotify(e instanceof Error ? e.message : 'Failed to save file.', 'error');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!sandboxOpen || runnableKind !== 'js') return;
    const runToken = `nx_run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setJsLogs([]);
    setJsRunning(true);

    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || typeof data !== 'object' || data.token !== runToken) return;
      if (data.kind === 'log') {
        setJsLogs((prev) =>
          [...prev, { level: String(data.level || 'info'), text: String(data.text || '') }].slice(
            0,
            100
          )
        );
      } else if (data.kind === 'done') {
        setJsRunning(false);
      } else if (data.kind === 'ready' && !codeSentRef.current) {
        codeSentRef.current = true;
        iframeRef.current?.contentWindow?.postMessage(
          { token: runToken, kind: 'run', code },
          '*'
        );
      }
    };

    codeSentRef.current = false;
    window.addEventListener('message', onMessage);
    const timeoutId = window.setTimeout(() => {
      setJsRunning(false);
      if (iframeRef.current) {
        iframeRef.current.srcdoc = '';
      }
      setJsLogs((prev) => [
        ...prev,
        { level: 'warn', text: 'Sandbox execution stopped after 3.0s safety timeout.' },
      ]);
    }, 3000);

    // r24: sandbox moved to a dedicated /sandbox.html page (null-origin iframe,
    // own permissive CSP) — the parent document keeps its strict hash CSP and
    // srcdoc frames would inherit it, blocking the runner's inline script.
    const sandboxSrc = `/sandbox.html?token=${encodeURIComponent(runToken)}`;
    if (iframeRef.current && iframeRef.current.getAttribute('data-src-for') !== runToken) {
      iframeRef.current.setAttribute('data-src-for', runToken);
      iframeRef.current.src = sandboxSrc;
    }

    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timeoutId);
    };
  }, [sandboxOpen, runnableKind, code]);

  const rawLines = useMemo(() => code.split('\n'), [code]);
  const lineCount = rawLines.length;

  const highlightedLines = useMemo(() => {
    return rawLines.map((ln, idx) => (
      <div key={idx} className="leading-relaxed flex">
        <span
          aria-hidden="true"
          className="select-none w-7 pr-2.5 text-right text-[11px] font-mono text-[var(--text-muted)] shrink-0"
        >
          {idx + 1}
        </span>
        <span className="flex-1 min-w-0">
          {highlightCodeLine(ln, idx)}
          {idx < rawLines.length - 1 ? '\n' : ''}
        </span>
      </div>
    ));
  }, [rawLines]);

  const htmlPreviewSrcDoc = useMemo(() => {
    if (runnableKind !== 'html') return '';
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'unsafe-inline';"><style>body{margin:12px;font-family:system-ui,sans-serif;background:#0b1120;color:#f8fafc;}</style></head><body>${code}</body></html>`;
  }, [runnableKind, code]);

  return (
    <div
      data-testid="ai-code-block"
      data-material-role="solid-fallback"
      className="my-3 rounded-xl overflow-hidden nexus-code-surface shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 nexus-code-header">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            data-testid="ai-code-collapse-btn"
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex min-h-7 items-center gap-1.5 text-left hover:text-[var(--text-primary)] transition"
            title={collapsed ? 'Expand code block' : 'Collapse code block'}
          >
            {collapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            )}
            <Terminal className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] shrink-0" />
            <span className="text-[11px] font-mono font-semibold tracking-wider text-[var(--text-secondary)]">
              {displayLang}
            </span>
          </button>
          <span className="ai-code-lines text-[11px] font-mono px-1.5 py-0.5 rounded-sm bg-[var(--solid-card-subtle)] text-[var(--text-muted)] tabular-nums whitespace-nowrap">
            {lineCount} {lineCount === 1 ? 'line' : 'lines'}
          </span>
          {incomplete && <StatusBadge label="Streaming…" tone="accent" pulse />}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="ai-code-copy-btn"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium solid-surface-subtle glass-hover text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
            title="Copy code block"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span className="text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="ai-code-save-btn"
            disabled={saving || incomplete}
            onClick={handleSave}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium solid-surface-subtle glass-hover text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition"
            title="Save code block to file"
          >
            <Download className="w-3 h-3" />
            <span>Save</span>
          </button>

          {runnableKind && !incomplete && (
            <button
              type="button"
              data-testid="ai-code-run-btn"
              onClick={() => setConfirmRunOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium liquid-cta-tinted transition"
              title="Run inside isolated zero-network browser sandbox"
            >
              <Play className="w-3 h-3" />
              <span>Run Sandbox</span>
            </button>
          )}
        </div>
      </div>

      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="w-full px-3.5 py-2 text-left text-[11px] font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-[var(--solid-card-subtle)] transition flex items-center justify-between"
        >
          <span className="truncate">
            {rawLines[0]?.trim() || '…'}
          </span>
          <span className="shrink-0 ml-3 text-[var(--nexus-accent-ink)]">
            Expand {lineCount} lines
          </span>
        </button>
      ) : (
        <pre className="p-3.5 text-xs font-mono text-[var(--text-code)] overflow-x-auto select-text m-0">
          <code>{highlightedLines}</code>
        </pre>
      )}

      {/* Explicit Confirmation Modal Before Running Generated Code */}
      <GlassModal
        open={confirmRunOpen}
        title="Run Code in Isolated Sandbox?"
        subtitle="Explicit user confirmation required before executing AI-generated code"
        onClose={() => setConfirmRunOpen(false)}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 p-3 rounded-xl tone-warning-badge">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed space-y-1">
              <div className="font-semibold">Isolated Execution Environment</div>
              <p>
                This {displayLang} snippet will run inside a null-origin browser iframe (
                <code className="font-mono">sandbox=&quot;allow-scripts&quot;</code>) with{' '}
                <strong>no network access, no filesystem access, and no NEXUS RPC privileges</strong>
                . Review unfamiliar code before running.
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <GlassButton variant="ghost" onClick={() => setConfirmRunOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton
              variant="primary"
              testId="ai-code-confirm-run-btn"
              icon={<Play className="w-3.5 h-3.5" />}
              onClick={() => {
                setConfirmRunOpen(false);
                setSandboxOpen(true);
              }}
            >
              Execute in Sandbox
            </GlassButton>
          </div>
        </div>
      </GlassModal>

      {/* Isolated Sandbox Output Modal */}
      <GlassModal
        open={sandboxOpen}
        title={`Sandbox Output (${displayLang})`}
        subtitle="Null-origin isolated sandbox • Network & Host APIs blocked"
        onClose={() => setSandboxOpen(false)}
        maxWidth="max-w-2xl"
      >
        {runnableKind === 'js' ? (
          <div className="space-y-3">
            <iframe
              ref={iframeRef}
              tabIndex={-1}
              aria-hidden="true"
              title="Isolated JS Sandbox"
              sandbox="allow-scripts"
              className="hidden"
            />
            <div
              data-testid="ai-sandbox-console"
              className="rounded-xl nexus-code-surface p-3.5 font-mono text-xs min-h-[120px] max-h-72 overflow-y-auto space-y-1.5"
            >
              {jsLogs.length === 0 ? (
                <div className="text-[var(--text-muted)]">
                  {jsRunning
                    ? 'Executing in isolated sandbox…'
                    : 'Execution finished with no console output.'}
                </div>
              ) : (
                jsLogs.map((l, idx) => (
                  <div
                    key={idx}
                    className={
                      l.level === 'error'
                        ? 'text-rose-400 whitespace-pre-wrap'
                        : l.level === 'warn'
                          ? 'text-amber-300 whitespace-pre-wrap'
                          : l.level === 'result'
                            ? 'text-emerald-400 whitespace-pre-wrap'
                            : 'text-[var(--text-code)] whitespace-pre-wrap'
                    }
                  >
                    {l.text}
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <iframe
            title="Isolated HTML/SVG Preview"
            sandbox="allow-scripts"
            srcDoc={htmlPreviewSrcDoc}
            className="w-full h-80 rounded-xl nexus-code-surface"
          />
        )}
      </GlassModal>
    </div>
  );
};

function sanitizeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: inline code `...`, inline math $...$ or \(...\), links [label](url), bold **...**, strike ~~...~~, italic *...*
  const inlineRe =
    /(`[^`\n]+`)|(\\\([^\n]+?\\\)|\$(?!\s)[^$\n]+?(?<!\s)\$)|(\[([^\]\n]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(\*([^*\n]+)\*)/g;

  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = inlineRe.exec(text)) !== null) {
    if (m.index > last) {
      nodes.push(text.slice(last, m.index));
    }
    const key = `${keyPrefix}_in_${idx++}`;
    if (m[1]) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded-md bg-[var(--solid-card-elevated)] border border-[var(--solid-card-border)] font-mono text-[12px] font-medium text-[var(--nexus-accent-ink)]"
        >
          {m[1].slice(1, -1)}
        </code>
      );
    } else if (m[2]) {
      const rawMath = m[2].startsWith('\\(') ? m[2].slice(2, -2) : m[2].slice(1, -1);
      nodes.push(
        <span
          key={key}
          className="px-1.5 py-0.5 rounded-sm bg-[var(--solid-card-elevated)] border border-[var(--solid-card-border)] font-serif italic text-[13px] text-[var(--text-primary)]"
        >
          {formatMathExpression(rawMath)}
        </span>
      );
    } else if (m[3]) {
      const label = m[4];
      const safeHref = sanitizeHref(m[5]);
      if (safeHref) {
        nodes.push(
          <a
            key={key}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[var(--nexus-accent-ink)] underline underline-offset-2 hover:opacity-85"
          >
            <span>{label}</span>
            <ExternalLink className="w-3 h-3 inline shrink-0" />
          </a>
        );
      } else {
        nodes.push(label);
      }
    } else if (m[6]) {
      nodes.push(
        <strong key={key} className="font-semibold text-[var(--text-primary)]">
          {renderInlineMarkdown(m[7], `${key}_b`)}
        </strong>
      );
    } else if (m[8]) {
      nodes.push(
        <del key={key} className="opacity-70">
          {m[9]}
        </del>
      );
    } else if (m[10]) {
      nodes.push(
        <em key={key} className="italic">
          {m[11]}
        </em>
      );
    }
    last = m.index + m[0].length;
  }

  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

type MdSegment =
  | { kind: 'code'; language: string; code: string; incomplete: boolean }
  | { kind: 'math'; expr: string }
  | { kind: 'markdown'; content: string };

function splitTopLevelBlocks(source: string): MdSegment[] {
  const segments: MdSegment[] = [];
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let mdBuf: string[] = [];
  let i = 0;

  const flushMd = () => {
    if (mdBuf.length > 0) {
      segments.push({ kind: 'markdown', content: mdBuf.join('\n') });
      mdBuf = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*```([A-Za-z0-9_+.-]*)\s*$/);
    if (fenceMatch) {
      flushMd();
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      let closed = false;
      while (i < lines.length) {
        if (/^\s*```\s*$/.test(lines[i])) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      segments.push({
        kind: 'code',
        language: lang,
        code: codeLines.join('\n'),
        incomplete: !closed,
      });
      continue;
    }

    // Block math $$ ... $$ or \[ ... \]
    if (line.trim().startsWith('$$') || line.trim().startsWith('\\[')) {
      const closer = line.trim().startsWith('$$') ? '$$' : '\\]';
      const strippedStart = line.trim().slice(2);
      if (strippedStart.endsWith(closer) && strippedStart.length > closer.length) {
        flushMd();
        segments.push({
          kind: 'math',
          expr: strippedStart.slice(0, -closer.length),
        });
        i += 1;
        continue;
      }
      flushMd();
      const mathLines: string[] = strippedStart ? [strippedStart] : [];
      i += 1;
      while (i < lines.length) {
        const curTrim = lines[i].trim();
        if (curTrim.endsWith(closer)) {
          const before = curTrim.slice(0, -closer.length);
          if (before) mathLines.push(before);
          i += 1;
          break;
        }
        mathLines.push(lines[i]);
        i += 1;
      }
      segments.push({ kind: 'math', expr: mathLines.join('\n') });
      continue;
    }

    mdBuf.push(line);
    i += 1;
  }

  flushMd();
  return segments;
}

function renderMarkdownProse(content: string, blockKey: string): React.ReactNode[] {
  const lines = content.split('\n');
  const out: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push(
        <hr
          key={`${blockKey}_hr_${i}`}
          className="my-3 border-0 border-t border-[var(--solid-card-border)]"
        />
      );
      i += 1;
      continue;
    }

    // Structured OMNIBRAIN Verified Calculation / Telemetry Callout Card
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const rawTitle = hMatch[2].trim();
      const isVerifiedSection =
        (level === 3 || level === 4) &&
        /^(?:Verified\s|Dual-Method\s|SI\s+Dimensional\s|Hardware\s+Thermal\s|Static\s+Code\s+Audit|Native\s+Optical)/i.test(
          rawTitle
        );

      if (isVerifiedSection) {
        let j = i + 1;
        while (j < lines.length && lines[j].trim() === '') j += 1;
        const bulletRows: string[] = [];
        while (j < lines.length && /^\s*[-*+]\s+/.test(lines[j])) {
          bulletRows.push(lines[j].replace(/^\s*[-*+]\s+/, ''));
          j += 1;
        }
        if (bulletRows.length > 0) {
          out.push(
            <div
              key={`${blockKey}_vcard_${i}`}
              data-testid="ai-verified-callout"
              className="my-3 rounded-2xl border border-[var(--solid-card-border)] bg-[var(--solid-card-subtle)] overflow-hidden"
            >
              <div className="px-3.5 py-2 bg-[var(--solid-card-elevated)] border-b border-[var(--solid-card-border)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-[var(--status-success-text)] shrink-0" />
                  <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                    {renderInlineMarkdown(rawTitle, `${blockKey}_vtitle_${i}`)}
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-md tone-success-badge text-[11px] font-mono font-semibold shrink-0">
                  VERIFIED
                </span>
              </div>
              <div className="p-3.5 space-y-1.5 text-[13px]">
                {bulletRows.map((rowText, bIdx) => {
                  const kvMatch = rowText.match(/^\*\*([^*]+)\*\*\s*:\s*(.+)$/);
                  if (kvMatch) {
                    return (
                      <div
                        key={bIdx}
                        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-1 border-b last:border-b-0 border-[var(--border-subtle)]"
                      >
                        <span className="text-xs font-semibold text-[var(--text-secondary)]">
                          {renderInlineMarkdown(kvMatch[1], `${blockKey}_vk_${i}_${bIdx}`)}
                        </span>
                        <span className="text-xs sm:text-[13px] text-[var(--text-primary)] tabular-nums text-right">
                          {renderInlineMarkdown(kvMatch[2], `${blockKey}_vv_${i}_${bIdx}`)}
                        </span>
                      </div>
                    );
                  }
                  return (
                    <div key={bIdx} className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                      {renderInlineMarkdown(rowText, `${blockKey}_vb_${i}_${bIdx}`)}
                    </div>
                  );
                })}
              </div>
            </div>
          );
          i = j;
          continue;
        }
      }

      const body = renderInlineMarkdown(rawTitle, `${blockKey}_h_${i}`);
      const cls =
        level === 1
          ? 'text-lg font-bold tracking-tight mt-4 mb-2 pb-1.5 border-b border-[var(--solid-card-border)] text-[var(--text-primary)]'
          : level === 2
            ? 'text-base font-bold tracking-tight mt-4 mb-2 text-[var(--text-primary)]'
            : level === 3
              ? 'text-[14px] font-semibold mt-3.5 mb-1.5 text-[var(--text-primary)]'
              : 'text-xs font-semibold uppercase tracking-wider mt-3 mb-1 text-[var(--text-secondary)]';
      out.push(
        <div key={`${blockKey}_hd_${i}`} role="heading" aria-level={level} className={cls}>
          {body}
        </div>
      );
      i += 1;
      continue;
    }

    // Markdown Table (with Data-Grounded Table <-> Proportional Chart Toggle)
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseRow(lines[i]);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      out.push(
        <GroundedDataTableView
          key={`${blockKey}_tbl_${i}`}
          headers={headers}
          rows={rows}
          blockKey={`${blockKey}_tbl_${i}`}
        />
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      out.push(
        <blockquote
          key={`${blockKey}_bq_${i}`}
          className="my-3 pl-3.5 pr-3 py-2 border-l-2 border-[var(--nexus-accent)] text-[13px] leading-relaxed text-[var(--text-secondary)] italic bg-[var(--solid-card-subtle)] rounded-r-xl max-w-[78ch]"
        >
          {renderInlineMarkdown(quoteLines.join(' '), `${blockKey}_bqi_${i}`)}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
        i += 1;
      }
      out.push(
        <ul
          key={`${blockKey}_ul_${i}`}
          className="my-2.5 pl-5 list-disc space-y-1.5 text-[14px] text-[var(--text-secondary)] max-w-[78ch] marker:text-[var(--nexus-accent-ink)]"
        >
          {items.map((it, idx) => (
            <li key={idx} className="leading-[1.68]">
              {renderInlineMarkdown(it, `${blockKey}_uli_${i}_${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      out.push(
        <ol
          key={`${blockKey}_ol_${i}`}
          className="my-2.5 pl-5 list-decimal space-y-1.5 text-[14px] text-[var(--text-secondary)] max-w-[78ch] marker:text-[var(--nexus-accent-ink)] marker:font-semibold"
        >
          {items.map((it, idx) => (
            <li key={idx} className="leading-[1.68]">
              {renderInlineMarkdown(it, `${blockKey}_oli_${i}_${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Standard paragraph (coalesce consecutive plain lines)
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s?|---|\*\*\*)/.test(lines[i].trim()) &&
      !(
        lines[i].includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      )
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }

    out.push(
      <p
        key={`${blockKey}_p_${i}`}
        className="my-2.5 text-[14px] leading-[1.7] max-w-[78ch] text-[var(--text-primary)] whitespace-pre-wrap break-words"
      >
        {renderInlineMarkdown(paraLines.join('\n'), `${blockKey}_pi_${i}`)}
      </p>
    );
  }

  return out;
}

function parseGroundedMetricCell(raw: string): number | null {
  const clean = raw
    .replace(/[*`~$€£]/g, '')
    .replace(/,/g, '')
    .trim();
  const m = clean.match(
    /^(-?\d+(?:\.\d+)?)\s*(%|k|m|b|wh|kwh|w|ms|s|min|h|gb|mb|gib|mib|°c)?$/i
  );
  if (!m) return null;
  let val = Number(m[1]);
  if (!Number.isFinite(val)) return null;
  const suffix = (m[2] || '').toLowerCase();
  if (suffix === 'k') val *= 1_000;
  else if (suffix === 'm') val *= 1_000_000;
  else if (suffix === 'b') val *= 1_000_000_000;
  return val;
}

const GroundedDataTableView: React.FC<{
  headers: string[];
  rows: string[][];
  blockKey: string;
}> = ({ headers, rows, blockKey }) => {
  const [view, setView] = useState<'table' | 'chart'>('table');
  const [copiedCsv, setCopiedCsv] = useState(false);

  const chartSpec = useMemo(() => {
    if (rows.length < 2 || headers.length < 2) return null;
    for (let col = 1; col < headers.length; col++) {
      const parsed = rows.map((r) => parseGroundedMetricCell(r[col] || ''));
      if (parsed.every((v) => v !== null)) {
        const nums = parsed as number[];
        const maxAbs = Math.max(...nums.map((n) => Math.abs(n)), 1e-9);
        return {
          valueColIdx: col,
          metricHeader: headers[col],
          labelHeader: headers[0],
          maxAbs,
          points: rows.map((r, idx) => ({
            label: (r[0] || `#${idx + 1}`).replace(/[*`]/g, ''),
            rawDisplay: (r[col] || '').replace(/[*`]/g, ''),
            numeric: nums[idx],
          })),
        };
      }
    }
    return null;
  }, [headers, rows]);

  const copyCsvTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copyCsvTimerRef.current !== null) {
        window.clearTimeout(copyCsvTimerRef.current);
      }
    };
  }, []);

  const copyCsv = async () => {
    const esc = (s: string) => `"${s.replace(/[*`]/g, '').replace(/"/g, '""')}"`;
    const csv = [
      headers.map(esc).join(','),
      ...rows.map((r) => headers.map((_, i) => esc(r[i] || '')).join(',')),
    ].join('\n');
    try {
      const ok = await copyTextToClipboard(csv);
      if (!ok) throw new Error('clipboard unavailable');
      setCopiedCsv(true);
      if (copyCsvTimerRef.current !== null) {
        window.clearTimeout(copyCsvTimerRef.current);
      }
      copyCsvTimerRef.current = window.setTimeout(() => {
        copyCsvTimerRef.current = null;
        setCopiedCsv(false);
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      data-testid="ai-markdown-table"
      className="my-3.5 overflow-hidden rounded-xl solid-surface-subtle"
    >
      <div className="px-3 py-1.5 bg-[var(--solid-card-elevated)] border-b border-[var(--solid-card-border)] flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[var(--text-muted)] truncate">
          {headers[0] || 'Structured Data'} ({rows.length} rows)
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {chartSpec && (
            <div
              data-testid="ai-table-chart-toggle"
              className="liquid-segmented-strip inline-flex items-center p-0.5 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setView('table')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold transition ${
                  view === 'table'
                    ? 'liquid-active-pill text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <TableIcon className="w-3 h-3" />
                <span>Table</span>
              </button>
              <button
                type="button"
                onClick={() => setView('chart')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold transition ${
                  view === 'chart'
                    ? 'liquid-active-pill text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <BarChart3 className="w-3 h-3" />
                <span>Chart</span>
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={copyCsv}
            title="Copy table as CSV"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg glass-hover text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {copiedCsv ? (
              <Check className="w-3 h-3 text-emerald-400" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
            <span>{copiedCsv ? 'Copied' : 'CSV'}</span>
          </button>
        </div>
      </div>

      {view === 'chart' && chartSpec ? (
        <div data-testid="ai-grounded-chart" className="p-4 space-y-2.5">
          <div className="text-[11px] font-semibold text-[var(--text-muted)] flex items-center justify-between">
            <span>{chartSpec.labelHeader}</span>
            <span>{chartSpec.metricHeader} (Grounded Values Only)</span>
          </div>
          {chartSpec.points.map((pt, idx) => {
            const pct = Math.max(
              3,
              Math.min(100, (Math.abs(pt.numeric) / chartSpec.maxAbs) * 100)
            );
            return (
              <div key={idx} className="space-y-1">
                <div className="flex items-center justify-between gap-3 text-xs tabular-nums">
                  <span className="font-medium text-[var(--text-primary)] truncate">
                    {pt.label}
                  </span>
                  <span className="font-bold text-[var(--nexus-accent-ink)] shrink-0">
                    {pt.rawDisplay}
                  </span>
                </div>
                <div className="h-2 rounded-full glass-track overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      pt.numeric < 0 ? 'bg-rose-500' : 'bg-[var(--nexus-accent)]'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-[13px] border-collapse tabular-nums">
            <thead className="bg-[var(--solid-card-subtle)] text-[var(--text-primary)]">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className="px-3.5 py-2 text-left font-semibold border-b border-[var(--solid-card-border)]"
                  >
                    {renderInlineMarkdown(h, `${blockKey}_th_${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--solid-card-border)]">
              {rows.map((r, rIdx) => (
                <tr
                  key={rIdx}
                  className="hover:bg-[var(--mat-interactive-hover-bg)] transition-colors"
                >
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-3.5 py-2 text-[var(--text-secondary)] leading-relaxed"
                    >
                      {renderInlineMarkdown(r[cIdx] || '', `${blockKey}_td_${rIdx}_${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const AiMarkdown: React.FC<
  {
    content: string;
    /** Summaries of the verified tool results of this answer, for the "checked" marks. */
    verified?: string[];
  } & CodeActionProps
> = React.memo(({ content, onSaveSnippet, onNotify, verified }) => {
  const segments = useMemo(() => splitTopLevelBlocks(content), [content]);

  return (
    <div className="space-y-1 min-w-0">
      {segments.map((seg, idx) => {
        if (seg.kind === 'code' && isWidget(seg.language)) {
          if (seg.incomplete) {
            return <div key={`seg_w_${idx}`} className="aw aw-wait" data-testid="ai-widget-drawing" aria-label="Drawing" />;
          }
          const value = parseWidget(seg.language, seg.code);
          if (value) {
            return <AiWidget key={`seg_w_${idx}`} lang={seg.language.toLowerCase() as never} value={value} verified={verified} />;
          }
        }
        if (seg.kind === 'code') {
          return (
            <CodeBlockView
              key={`seg_code_${idx}`}
              language={seg.language}
              code={seg.code}
              incomplete={seg.incomplete}
              onSaveSnippet={onSaveSnippet}
              onNotify={onNotify}
            />
          );
        }
        if (seg.kind === 'math') {
          return (
            <div
              key={`seg_math_${idx}`}
              className="my-2.5 px-4 py-2.5 rounded-xl bg-[var(--solid-card-elevated)] border border-[var(--solid-card-border)] font-serif italic text-sm text-[var(--text-primary)] overflow-x-auto text-center"
            >
              {formatMathExpression(seg.expr)}
            </div>
          );
        }
        return (
          <React.Fragment key={`seg_md_${idx}`}>
            {renderMarkdownProse(seg.content, `b${idx}`)}
          </React.Fragment>
        );
      })}
    </div>
  );
});
