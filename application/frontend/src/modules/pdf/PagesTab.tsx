/** PDF Studio, Join and cut: several PDFs into one, or one cut into parts, page by page. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpDown, RotateCcw, RotateCw, Trash2, X } from 'lucide-react';
import type { PdfMergeSplitResult } from '../../types/nexus';
import { formatBytes, nexusRpc } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { parsePageRangeSpec } from '../../utils/pdfRenderer';
import { AddMore, DropCard } from '../files/DropCard';
import { said } from '../files/JobList';
import { isPdf, openPdf, pagesSaid, stemOf, type PdfDoc } from './doc';
import { moved, PageGrid, Paper } from './PageGrid';
import { ResultBar } from './ResultBar';
import { StackScene } from './StackScene';
import type { TabProps } from './types';

interface Leaf {
  id: string;
  label: string;
  doc: PdfDoc;
  n: number;
  turn: number;
}

type Way = 'single_pdf' | 'split_ranges' | 'split_every_page';

const WAYS: { id: Way; label: string; text: string; mode: string }[] = [
  { id: 'single_pdf', label: 'One PDF', text: 'All pages in the order shown', mode: 'merge_single' },
  { id: 'split_ranges', label: 'Several PDFs', text: 'You say which pages go together', mode: 'split_ranges' },
  { id: 'split_every_page', label: 'One PDF for each page', text: 'Packed into a ZIP', mode: 'split_each_page' },
];

let count = 0;
const leaves = (doc: PdfDoc): Leaf[] =>
  doc.info.pages.map((p) => {
    count += 1;
    return { id: `l${count}`, label: `${doc.name}, page ${p.page_number}`, doc, n: p.page_number, turn: 0 };
  });

export const PagesTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [docs, setDocs] = useState<PdfDoc[]>([]);
  const [pages, setPages] = useState<Leaf[]>([]);
  const [reading, setReading] = useState('');
  const [way, setWay] = useState<Way>('single_pdf');
  const [ranges, setRanges] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PdfMergeSplitResult | null>(null);
  const [big, setBig] = useState<Leaf | null>(null);
  const lastBig = useRef<Leaf | null>(null);
  if (big) lastBig.current = big;
  const open = useRef(docs);
  open.current = docs;
  useEffect(() => () => open.current.forEach((d) => d.art.close()), []);

  const add = useCallback(
    (files: File[]) => {
      const pdfs = files.filter(isPdf);
      if (!pdfs.length) {
        if (files.length) notify('Only PDF files fit here.', 'error');
        return;
      }
      void (async () => {
        for (const file of pdfs) {
          setReading(file.name);
          try {
            const doc = await openPdf(file);
            setDocs((l) => [...l, doc]);
            setPages((l) => [...l, ...leaves(doc)]);
            setResult(null);
          } catch (e: unknown) {
            notify(`${file.name}: ${said(e, 'it could not be read.')}`, 'error');
          }
        }
        setReading('');
      })();
    },
    [notify]
  );
  useEffect(() => {
    if (incoming) add(incoming.files);
  }, [incoming, add]);

  const change = (next: (l: Leaf[]) => Leaf[]) => {
    setPages(next);
    setResult(null);
  };
  const removeDoc = (d: PdfDoc) => {
    d.art.close();
    setDocs((l) => l.filter((x) => x.id !== d.id));
    change((l) => l.filter((p) => p.doc.id !== d.id));
  };

  const parsed = useMemo(() => parsePageRangeSpec(ranges, pages.length), [ranges, pages.length]);
  const asked = way !== 'split_every_page' && ranges.trim() !== '';
  /** Which of the new files a page goes to. */
  const partOf = useMemo(() => {
    const m = new Map<number, number>();
    if (asked && !parsed.error) parsed.groups.forEach((g, i) => g.pages.forEach((p) => m.has(p) || m.set(p, i + 1)));
    return m;
  }, [asked, parsed]);
  const missing = way === 'split_ranges' && !ranges.trim();

  const make = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await nexusRpc<PdfMergeSplitResult>('pdf_merge_split', {
        pages: pages.map((p) => ({ source_path: p.doc.path, page_number: p.n, extra_rotation_deg: p.turn })),
        range_expr: asked ? ranges.trim() : null,
        export_mode: WAYS.find((w) => w.id === way)?.mode,
        output_filename: name.trim() || suggested,
      });
      setResult(r);
      onMade();
    } catch (e: unknown) {
      notify(said(e, 'It did not work.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const suggested = docs.length ? (docs.length > 1 && way === 'single_pdf' ? `${stemOf(docs[0].name)} and more` : stemOf(docs[0].name)) : 'Document';

  if (!docs.length) {
    return (
      <DropCard
        scene={<StackScene active={active && over === null} />}
        title={reading ? `Reading ${reading}` : 'Drop one PDF or several'}
        text="Put pages in a new order, turn them, take some out, join documents or cut one into parts. Text stays text."
        over={over !== null}
        onFiles={(l) => add(l.map((i) => i.file))}
        testId="pdf-merge-dropzone"
        inputTestId="pdf-merge-file-input"
        accept=".pdf,application/pdf"
        button="Choose PDFs"
      />
    );
  }
  return (
    <div className="pd-work">
      <section className="nx-card pd-main" data-over={over !== null}>
        <div className="fw-bench-head">
          <h3>
            {pagesSaid(pages.length)}
            <small>{reading ? `Reading ${reading}` : formatBytes(docs.reduce((a, d) => a + d.size, 0))}</small>
          </h3>
          <AddMore onFiles={(l) => add(l.map((i) => i.file))} testId="pdf-merge-file-input" accept=".pdf,application/pdf" label="Add a PDF" />
          <ActionMenu
            label="More for these pages"
            actions={[
              { id: 'turn', label: 'Turn all pages', icon: RotateCw, run: () => change((l) => l.map((p) => ({ ...p, turn: (p.turn + 90) % 360 }))) },
              { id: 'reverse', label: 'Reverse the order', icon: ArrowUpDown, run: () => change((l) => [...l].reverse()) },
              { id: 'reset', label: 'Back to the beginning', icon: RotateCcw, run: () => change(() => docs.flatMap(leaves)) },
              { id: 'clear', label: 'Remove everything', icon: Trash2, apart: true, run: () => docs.forEach(removeDoc) },
            ]}
          />
        </div>
        {docs.length > 1 && (
          <ul className="pd-docs">
            {docs.map((d, i) => (
              <li key={d.id}>
                <b>{String.fromCharCode(65 + (i % 26))}</b>
                <span title={d.name}>{d.name}</span>
                <button type="button" aria-label={`Remove ${d.name}`} onClick={() => removeDoc(d)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <PageGrid
          items={pages}
          onMove={(a, b) => change((l) => moved(l, a, b))}
          onPress={(p) => setBig(p)}
          dim={(_, i) => asked && !parsed.error && !partOf.has(i + 1)}
          tileTestId={(i) => `merge-page-thumb-${i}`}
          render={(p) => <Paper doc={p.doc} n={p.n} turn={p.turn} />}
          foot={(p, i) => (
            <>
              <b>{i + 1}</b>
              <small>
                {way === 'split_ranges' && partOf.has(i + 1)
                  ? `File ${partOf.get(i + 1)}`
                  : docs.length > 1
                    ? `${String.fromCharCode(65 + (docs.findIndex((d) => d.id === p.doc.id) % 26))}, page ${p.n}`
                    : p.n !== i + 1
                      ? `was ${p.n}`
                      : ''}
              </small>
            </>
          )}
          tools={(p, i) => (
            <>
              <button type="button" aria-label="Move earlier" title="Earlier" disabled={i === 0} onClick={() => change((l) => moved(l, i, i - 1))}>
                <ArrowLeft className="w-4 h-4" />
              </button>
              <button type="button" aria-label="Turn to the right" title="Turn" data-testid={`rotate-merge-page-${i}`} onClick={() => change((l) => l.map((x) => (x.id === p.id ? { ...x, turn: (x.turn + 90) % 360 } : x)))}>
                <RotateCw className="w-4 h-4" />
              </button>
              <button type="button" aria-label="Take this page out" title="Take out" data-testid={`delete-merge-page-${i}`} onClick={() => change((l) => l.filter((x) => x.id !== p.id))}>
                <X className="w-4 h-4" />
              </button>
              <button type="button" aria-label="Move later" title="Later" disabled={i === pages.length - 1} onClick={() => change((l) => moved(l, i, i + 1))}>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}
        />
        {!pages.length && <p className="fw-hint">Every page was taken out. Choose “Back to the beginning” in the menu to get them back.</p>}
      </section>
      <aside className="nx-card pd-side">
        <div className="md-choices pd-ways" role="radiogroup" aria-label="What to make">
          {WAYS.map((w) => (
            <button key={w.id} type="button" role="radio" aria-checked={way === w.id} className="pd-way" data-testid={`merge-mode-${w.id}`} onClick={() => { setWay(w.id); setResult(null); }}>
              <i />
              <span>
                <strong>{w.label}</strong>
                <small>{w.text}</small>
              </span>
            </button>
          ))}
        </div>
        {way !== 'split_every_page' && (
          <label className="pd-field">
            <span>{way === 'single_pdf' ? 'Only these pages' : 'Pages for each file'}</span>
            <input
              data-testid="pdf-merge-range-input"
              type="text"
              value={ranges}
              onChange={(e) => {
                setRanges(e.target.value);
                setResult(null);
              }}
              placeholder={way === 'single_pdf' ? 'All pages' : pages.length > 3 ? `1-${Math.floor(pages.length / 2)}, ${Math.floor(pages.length / 2) + 1}-${pages.length}` : '1, 2-3'}
              aria-invalid={Boolean(asked && parsed.error)}
            />
            <small data-tone={asked && parsed.error ? 'bad' : undefined}>
              {asked && parsed.error ? parsed.error : way === 'split_ranges' ? (asked ? `${parsed.groups.length} ${parsed.groups.length === 1 ? 'file' : 'files'}` : 'A comma starts the next file, for example 1-3, 4-6') : asked ? pagesSaid(parsed.pages.length) : 'For example 1-3, 8'}
            </small>
          </label>
        )}
        <label className="pd-field">
          <span>Name</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={suggested} data-testid="pdf-merge-name-input" />
        </label>
        <GlassButton variant="primary" size="lg" className="w-full" testId="run-merge-split-btn" loading={busy} disabled={!pages.length || missing || Boolean(asked && parsed.error)} onClick={() => void make()}>
          {way === 'single_pdf' ? 'Make the PDF' : 'Make the files'}
        </GlassButton>
        {result && (
          <ResultBar
            made={{
              path: result.primary_output_path,
              name: result.primary_filename,
              size: result.primary_size_bytes,
              note: result.parts.length > 1 ? `${result.parts.length} PDFs` : pagesSaid(result.total_pages_exported),
            }}
            look={look}
            notify={notify}
            testId="pdf-merge-result-banner"
            openTestId="pdf-merge-download-btn"
          />
        )}
        {result && result.parts.length > 1 && (
          <ul className="pd-parts">
            {result.parts.map((p) => (
              <li key={p.output_path}>
                <button type="button" className="md-link" onClick={() => look({ path: p.output_path, title: p.filename, size: p.size_bytes })}>
                  {p.filename}
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
      <GlassModal open={big !== null} title={lastBig.current?.label ?? ''} onClose={() => setBig(null)} maxWidth="max-w-2xl">
        {lastBig.current && (
          <div className="pd-big">
            <Paper doc={lastBig.current.doc} n={lastBig.current.n} turn={lastBig.current.turn} side={1100} />
          </div>
        )}
      </GlassModal>
    </div>
  );
};
