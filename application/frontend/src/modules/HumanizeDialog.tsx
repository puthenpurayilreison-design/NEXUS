/** A private editing sheet. The source, voice sample, and result stay in memory only. */
import { useEffect, useRef, useState } from 'react';
import { copyTextToClipboard, nexusRpc } from '../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../components/GlassUI';
import { Pick } from '../components/Rows';
import { island } from '../island';
import '../styles/humanizer.css';
interface Result {
  text: string;
  changes: { before: string; after: string; reason: string }[];
  kept_ok: boolean;
  warnings: string[];
  signals_before?: number;
  signals_after?: number;
}
function editId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}
export function HumanizeDialog({
  initial,
  close,
  useText,
  settings,
}: {
  initial: string;
  close: () => void;
  useText: (s: string) => void;
  settings: () => void;
}) {
  const [text, setText] = useState(initial),
    [language, setLanguage] = useState('auto'),
    [strength, setStrength] = useState('human'),
    [sample, setSample] = useState('');
  const [result, setResult] = useState<Result | null>(null),
    [tab, setTab] = useState<'result' | 'changes'>('result'),
    [notice, setNotice] = useState('');
  const [job, setJob] = useState<string | null>(null),
    [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const current = useRef<string | null>(null);
  const stop = () => {
    const id = current.current;
    if (id) void nexusRpc('humanize_cancel', { id }).catch(() => {});
  };
  useEffect(
    () => () => {
      stop();
      current.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!job) return;
    let live = true;
    let timer: number;
    const ask = async () => {
      try {
        const r = await nexusRpc<{ done: number; total: number } | null>('humanize_progress', { id: job });
        if (live) setProgress(r);
      } finally {
        if (live) timer = window.setTimeout(() => void ask().catch(() => {}), 550);
      }
    };
    void ask().catch(() => {});
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [job]);
  const run = async () => {
    if (current.current || !text.trim()) return;
    const id = editId();
    current.current = id;
    setJob(id);
    setNotice('');
    setProgress(null);
    setResult(null);
    try {
      const r = await nexusRpc<Result>('humanize', { run_id: id, text, language, strength, voice_sample: sample || null });
      if (current.current === id) {
        setResult(r);
        setTab('result');
      }
    } catch (e) {
      if (current.current === id) setNotice(e instanceof Error ? e.message : 'Could not finish the edit.');
    } finally {
      if (current.current === id) {
        current.current = null;
        setJob(null);
      }
    }
  };
  const copy = async () => {
    const ok = !!result && (await copyTextToClipboard(result.text));
    island.alert({ kind: ok ? 'copy' : 'error', title: ok ? 'Text copied' : 'Could not copy the text' });
  };
  return (
    <GlassModal
      open
      title="Humanize"
      subtitle="Make the writing clearer without changing what it says."
      onClose={close}
      maxWidth="max-w-2xl"
    >
      <div className="hu-sheet">
        <label>
          Original text
          <textarea
            rows={5}
            data-testid="humanizer-text"
            value={text}
            disabled={!!job}
            onChange={(e) => {
              setText(e.target.value);
              setResult(null);
            }}
          />
        </label>
        <details>
          <summary>Writing options</summary>
          <div className="hu-options">
            <label>
              Language
              <Pick disabled={!!job} value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="auto">Auto</option>
                <option value="it">Italian</option>
                <option value="en">English</option>
              </Pick>
            </label>
            <label>
              Strength
              <Pick disabled={!!job} value={strength} onChange={(e) => setStrength(e.target.value)}>
                <option value="human">Human: rewrite for AI detectors</option>
                <option value="full">Full: edit, keep my wording</option>
                <option value="light">Light: remove filler only</option>
              </Pick>
            </label>
            <label>
              Match my style
              <textarea
                disabled={!!job}
                rows={3}
                value={sample}
                onChange={(e) => setSample(e.target.value)}
                placeholder="Paste a short sample of your own writing (optional)"
              />
            </label>
          </div>
        </details>
        {job ? (
          <div role="status">
            {progress ? `Edited ${progress.done} of ${progress.total} passages` : 'Preparing edit…'}{' '}
            <GlassButton onClick={stop}>Cancel</GlassButton>
          </div>
        ) : (
          <GlassButton testId="humanizer-run" variant="primary" disabled={!text.trim()} onClick={run}>
            {result ? 'Try again' : 'Humanize text'}
          </GlassButton>
        )}
        {notice && (
          <p role="status">
            {notice} {/NEXUS AI|Ollama|model/.test(notice) && <GlassButton testId="humanizer-settings" onClick={settings}>Open NEXUS AI settings</GlassButton>}
          </p>
        )}
        {result && (
          <section className="hu-result nexus-card-standard">
            <SegmentedGlassBar<'result' | 'changes'>
              size="sm"
              value={tab}
              onChange={setTab}
              ariaLabel="Edited text"
              options={[
                { id: 'result', label: 'Result', testId: 'humanizer-result-tab' },
                { id: 'changes', label: 'Changes', testId: 'humanizer-changes' },
              ]}
            />
            {result.signals_after !== undefined && (
              <div className="hu-signals" data-testid="humanizer-signals" data-low={result.signals_after <= 15 || undefined}>
                <span>AI signals</span>
                <b>{result.signals_before}%</b>
                <i aria-hidden>→</i>
                <b>{result.signals_after}%</b>
                <small>NEXUS estimate from rhythm and stock phrases, not a detector site's score</small>
              </div>
            )}
            {!result.kept_ok && (
              <div role="alert" data-testid="humanizer-warning">
                <strong>Review these details before using the edit.</strong>
                <ul>
                  {result.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            {tab === 'result' ? (
              <p data-testid="humanizer-result">{result.text}</p>
            ) : result.changes.length ? (
              <ul>
                {result.changes.map((c, i) => (
                  <li key={i}>
                    <del>{c.before}</del> <ins>{c.after}</ins>
                    <small>{c.reason}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No changes needed.</p>
            )}
            <div>
              <GlassButton testId="humanizer-copy" onClick={copy}>
                Copy
              </GlassButton>{' '}
              <GlassButton onClick={() => useText(result.text)}>Use in chat</GlassButton>
            </div>
          </section>
        )}
      </div>
    </GlassModal>
  );
}
