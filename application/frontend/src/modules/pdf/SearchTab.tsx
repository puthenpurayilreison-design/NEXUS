/** PDF Studio, Searchable: scanned pages and photos of pages get their text read (OCR, in
 *  this page, offline) and put under the page, so the PDF can be searched and copied.
 *  "Copy text" gives only the text. Pages that already have text are left as they are. */
import { Tide } from '../../components/sea';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { ImagesToPdfResult } from '../../types/nexus';
import { copyTextToClipboard, getFileUrl, nexusRpc, stageWorkspaceFile } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { island } from '../../island';
import { closeOcr, readText, type OcrLang, type OcrWord } from '../../utils/ocr';
import { renderPdfPageHighDpi } from '../../utils/pdfRenderer';
import { AddMore, DropCard } from '../files/DropCard';
import { said } from '../files/JobList';
import { FlipScene } from '../files/Scenes';
import { isPdf, openPdf, pagesSaid, stemOf, type PdfDoc } from './doc';
import { PageGrid, Paper } from './PageGrid';
import { ResultBar } from './ResultBar';
import type { TabProps } from './types';
import { LANG } from '../../utils/lang';

interface LayerResult {
  filename: string;
  output_path: string;
  page_count: number;
  pages_with_new_text: number;
  words: number;
  output_bytes: number;
}

interface Preview {
  url: string;
  w: number;
  h: number;
  words: OcrWord[];
  confidence: number;
  text: string;
}

const isPicture = (f: File): boolean => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|tiff?|bmp)$/i.test(f.name);

/** Text already in a page (a PDF made from a document, not a scan). */
async function pageText(doc: PdfDoc, n: number): Promise<string> {
  const page = await (await doc.art.whole()).getPage(n);
  const content = await page.getTextContent();
  return content.items
    .map((i) => ('str' in i ? i.str : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const SearchTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [reading, setReading] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [lang, setLang] = useState<OcrLang>('auto');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [step, setStep] = useState<{ page: number; of: number; share: number } | null>(null);
  const [result, setResult] = useState<LayerResult | null>(null);
  const stop = useRef(false);
  const open = useRef<PdfDoc | null>(null);
  open.current = doc;
  useEffect(
    () => () => {
      stop.current = true;
      open.current?.art.close();
      void closeOcr();
    },
    []
  );

  const take = useCallback(
    async (files: File[]) => {
      const pdf = files.find(isPdf);
      const pics = files.filter(isPicture);
      if (!pdf && !pics.length) {
        if (files.length) notify('A PDF or photos of pages fit here.', 'error');
        return;
      }
      setResult(null);
      setPreview(null);
      try {
        let file = pdf;
        if (!file) {
          // Photos first become a PDF, one page each, as in "From pictures".
          setReading(pics.length === 1 ? pics[0].name : `${pics.length} photos`);
          const paths: string[] = [];
          for (const p of pics) paths.push((await stageWorkspaceFile(p)).staged_path);
          const made = await nexusRpc<ImagesToPdfResult>('pdf_images_merge', {
            images: paths.map((path) => ({ path, rotation_deg: 0 })),
            output_filename: pics.length === 1 ? stemOf(pics[0].name) : 'Scanned pages',
            page_size: 'a4',
            orientation: 'auto',
            margin_pt: 0,
            compress: false,
            compression_preset: null,
            draft: true,
          });
          const blob = await (await fetch(getFileUrl(made.output_path))).blob();
          file = new File([blob], made.filename, { type: 'application/pdf' });
        }
        setReading(file.name);
        const d = await openPdf(file);
        open.current?.art.close();
        setDoc(d);
        setPicked(new Set(d.info.pages.map((p) => p.page_number)));
      } catch (e: unknown) {
        notify(said(e, 'This file could not be read.'), 'error');
      } finally {
        setReading('');
      }
    },
    [notify]
  );
  useEffect(() => {
    if (incoming) void take(incoming.files);
  }, [incoming, take]);

  // Preview: the first chosen page, read once, with the words it found outlined.
  const first = [...picked].sort((a, b) => a - b)[0];
  const look1 = async () => {
    if (!doc || !first) return;
    setPreviewing(true);
    try {
      const pic = await renderPdfPageHighDpi(await doc.art.whole(), first, 200, 'png');
      const r = await readText(pic.blob, lang);
      setPreview({ url: URL.createObjectURL(pic.blob), w: pic.widthPx, h: pic.heightPx, words: r.words, confidence: r.confidence, text: r.text });
    } catch (e: unknown) {
      notify(said(e, 'The page could not be read. This browser may not support the OCR engine.'), 'error');
    } finally {
      setPreviewing(false);
    }
  };
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);

  if (!doc) {
    return (
      <DropCard
        scene={<FlipScene waiting={over ?? (active ? null : [])} only="pdf" />}
        title={reading ? `Reading ${reading}` : 'Drop a scanned PDF or photos of pages'}
        text="The text is read on this computer and put under each page, so you can search and copy it. Nothing is sent anywhere."
        over={over !== null}
        onFiles={(l) => void take(l.map((i) => i.file))}
        testId="ocr-dropzone"
        inputTestId="ocr-file-input"
        accept=".pdf,application/pdf,image/*"
        button="Choose a PDF or photos"
      />
    );
  }

  const total = doc.info.page_count;
  const list = [...picked].sort((a, b) => a - b);
  const busy = step !== null;

  /** Reads every chosen page; pages with text keep it. Returns the words per page and all the text. */
  const readAll = async (withWords: boolean) => {
    const pages: { page: number; w: number; h: number; words: OcrWord[] }[] = [];
    const texts: string[] = [];
    const pdf = await doc.art.whole();
    for (const [i, n] of list.entries()) {
      if (stop.current) return null;
      setStep({ page: i + 1, of: list.length, share: 0 });
      const had = await pageText(doc, n);
      if (had.length > 20) {
        texts.push(had);
        continue;
      }
      const pic = await renderPdfPageHighDpi(pdf, n, 300, 'png');
      const r = await readText(pic.blob, lang, (share) => setStep({ page: i + 1, of: list.length, share }));
      texts.push(r.text);
      if (withWords && r.words.length) pages.push({ page: n, w: pic.widthPx, h: pic.heightPx, words: r.words });
    }
    return { pages, text: texts.filter(Boolean).join('\n\n') };
  };

  const makeSearchable = async () => {
    stop.current = false;
    setResult(null);
    try {
      const got = await readAll(true);
      if (!got) return;
      if (!got.pages.length) {
        notify('Every chosen page already has text you can search.', 'info');
        return;
      }
      const r = await nexusRpc<LayerResult>('pdf_ocr_layer', { source_path: doc.path, display_name: stemOf(doc.name), pages: got.pages });
      setResult(r);
      onMade();
      island.alert({ kind: 'done', title: 'Searchable PDF ready', text: `Text on ${pagesSaid(r.pages_with_new_text)}` });
    } catch (e: unknown) {
      notify(said(e, 'The text could not be added.'), 'error');
    } finally {
      setStep(null);
    }
  };

  const copyText = async () => {
    stop.current = false;
    try {
      const got = await readAll(false);
      if (!got) return;
      const ok = got.text ? await copyTextToClipboard(got.text) : false;
      island.alert(ok ? { kind: 'clipboard', title: 'Text copied', text: `${got.text.length.toLocaleString(LANG)} characters` } : { kind: 'error', title: got.text ? 'Could not copy the text' : 'No text found' });
    } catch (e: unknown) {
      notify(said(e, 'The text could not be read.'), 'error');
    } finally {
      setStep(null);
    }
  };

  return (
    <div className="pd-work">
      <section className="nx-card pd-main" data-over={over !== null}>
        <div className="fw-bench-head">
          <h3>
            {picked.size === total ? pagesSaid(total) : `${picked.size} of ${pagesSaid(total)}`}
            <small title={doc.name}>{reading ? `Reading ${reading}` : doc.name}</small>
          </h3>
          <AddMore onFiles={(l) => void take(l.map((i) => i.file))} testId="ocr-file-input-more" accept=".pdf,application/pdf,image/*" label="Another file" multiple />
          <GlassButton size="sm" variant="ghost" onClick={() => setPicked(picked.size === total ? new Set() : new Set(doc.info.pages.map((p) => p.page_number)))}>
            {picked.size === total ? 'Choose none' : 'Choose all'}
          </GlassButton>
        </div>
        {preview ? (
          <figure className="ocr-preview" data-testid="ocr-preview">
            <div style={{ aspectRatio: `${preview.w} / ${preview.h}` }}>
              <img src={preview.url} alt={`Page ${first}`} />
              <svg viewBox={`0 0 ${preview.w} ${preview.h}`} aria-hidden="true">
                {preview.words.map((w, i) => (
                  <rect key={i} x={w.b[0]} y={w.b[1]} width={w.b[2] - w.b[0]} height={w.b[3] - w.b[1]} rx={4} />
                ))}
              </svg>
            </div>
            <figcaption>
              <strong>
                {preview.words.length} words found on page {first}
              </strong>
              <span>{preview.text.slice(0, 280) || 'No text found on this page.'}</span>
              <button type="button" className="md-link" onClick={() => setPreview(null)}>
                Back to the pages
              </button>
            </figcaption>
          </figure>
        ) : (
          <PageGrid
            items={doc.info.pages.map((p) => ({ id: `${doc.id}-${p.page_number}`, label: `Page ${p.page_number}`, n: p.page_number }))}
            onPress={(p) =>
              setPicked((s) => {
                const next = new Set(s);
                if (!next.delete(p.n)) next.add(p.n);
                return next;
              })
            }
            picked={(p) => picked.has(p.n)}
            tileTestId={(i) => `ocr-page-card-${i + 1}`}
            render={(p) => (
              <Paper doc={doc} n={p.n}>
                <span className="md-check pd-check" data-on={picked.has(p.n)}>
                  {picked.has(p.n) && <Check className="w-3.5 h-3.5" strokeWidth={3.2} />}
                </span>
              </Paper>
            )}
            foot={(p) => <b>{p.n}</b>}
          />
        )}
      </section>
      <aside className="nx-card pd-side">
        <div className="pd-field">
          <span>Language</span>
          <SegmentedGlassBar<OcrLang>
            layoutId="ocr-lang"
            size="sm"
            fullWidth
            ariaLabel="Language of the text"
            value={lang}
            onChange={(v) => {
              setLang(v);
              setPreview(null);
            }}
            options={[
              { id: 'auto', label: 'Auto', testId: 'ocr-lang-auto' },
              { id: 'ita', label: 'Italian', testId: 'ocr-lang-ita' },
              { id: 'eng', label: 'English', testId: 'ocr-lang-eng' },
            ]}
          />
          <small>Auto reads Italian and English together.</small>
        </div>
        <GlassButton size="sm" variant="secondary" className="w-full" testId="ocr-preview-btn" disabled={!first || previewing || busy} onClick={() => void look1()}>
          {previewing ? `Reading page ${first}…` : `Preview page ${first ?? ''}`}
        </GlassButton>
        {busy && step ? (
          <div className="pd-progress" role="status" data-testid="ocr-progress">
            <span>
              Page {step.page} of {step.of}
            </span>
            <button type="button" className="md-link" onClick={() => (stop.current = true)}>
              Stop
            </button>
            <Tide share={(step.page - 1 + step.share) / Math.max(1, step.of)} />
          </div>
        ) : (
          <>
            <GlassButton variant="primary" size="lg" className="w-full" testId="ocr-run-btn" disabled={!picked.size} onClick={() => void makeSearchable()}>
              Make searchable
            </GlassButton>
            <GlassButton variant="ghost" size="sm" className="w-full" testId="ocr-copy-btn" disabled={!picked.size} onClick={() => void copyText()}>
              Copy text
            </GlassButton>
          </>
        )}
        {result && (
          <ResultBar
            made={{ path: result.output_path, name: result.filename, size: result.output_bytes, note: `Text on ${pagesSaid(result.pages_with_new_text)}` }}
            look={look}
            notify={notify}
            testId="ocr-result"
            openTestId="ocr-open-btn"
          />
        )}
      </aside>
    </div>
  );
};

