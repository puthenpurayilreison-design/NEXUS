/** PDF Studio, To pictures: chosen pages become PNG, JPG or WEBP at the chosen sharpness. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { PdfImagesExportResult, RenderedPdfPageInput } from '../../types/nexus';
import { formatBytes, nexusRpc, stageWorkspaceFile } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { NexusSlider } from '../../components/NexusSlider';
import { parsePageRangeSpec, renderPdfPageHighDpi } from '../../utils/pdfRenderer';
import { AddMore, DropCard } from '../files/DropCard';
import { said } from '../files/JobList';
import { FlipScene } from '../files/Scenes';
import { isPdf, openPdf, pagesSaid, type PdfDoc } from './doc';
import { PageGrid, Paper } from './PageGrid';
import { ResultBar } from './ResultBar';
import type { TabProps } from './types';

type Format = 'png' | 'jpg' | 'webp';
const SHARP: { dpi: number; label: string; text: string }[] = [
  { dpi: 96, label: 'Small', text: 'For a chat' },
  { dpi: 150, label: 'Screen', text: 'Good to read' },
  { dpi: 300, label: 'Print', text: 'Sharp on paper' },
  { dpi: 600, label: 'Fine', text: 'Every detail, large files' },
];

export const ExportTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [reading, setReading] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [ranges, setRanges] = useState('');
  const [format, setFormat] = useState<Format>('png');
  const [dpi, setDpi] = useState(150);
  const [quality, setQuality] = useState(90);
  const [done, setDone] = useState<number | null>(null);
  const [result, setResult] = useState<PdfImagesExportResult | null>(null);
  const stop = useRef(false);
  const open = useRef<PdfDoc | null>(null);
  open.current = doc;
  useEffect(
    () => () => {
      stop.current = true;
      open.current?.art.close();
    },
    []
  );

  const take = useCallback(
    (files: File[]) => {
      const file = files.find(isPdf);
      if (!file) {
        if (files.length) notify('Only a PDF file fits here.', 'error');
        return;
      }
      setReading(file.name);
      openPdf(file)
        .then((d) => {
          open.current?.art.close();
          setDoc(d);
          setPicked(new Set(d.info.pages.map((p) => p.page_number)));
          setRanges('');
          setResult(null);
        })
        .catch((e: unknown) => notify(said(e, 'This PDF could not be read.'), 'error'))
        .finally(() => setReading(''));
    },
    [notify]
  );
  useEffect(() => {
    if (incoming) take(incoming.files);
  }, [incoming, take]);

  if (!doc) {
    return (
      <DropCard
        scene={<FlipScene waiting={over ?? (active ? null : [])} only="pdf" />}
        title={reading ? `Reading ${reading}` : 'Drop a PDF anywhere on this page'}
        text="Every page becomes a picture. Choose the pages and how sharp they should be."
        over={over !== null}
        onFiles={(l) => take(l.map((i) => i.file))}
        testId="pdf-to-images-dropzone"
        inputTestId="pdf-to-images-file-input"
        accept=".pdf,application/pdf"
        button="Choose a PDF"
      />
    );
  }

  const total = doc.info.page_count;
  const list = [...picked].sort((a, b) => a - b);
  const bad = ranges.trim() ? parsePageRangeSpec(ranges, total).error : null;
  const first = doc.info.pages[(list[0] ?? 1) - 1];
  const busy = done !== null;

  const run = async () => {
    stop.current = false;
    setDone(0);
    setResult(null);
    const images: RenderedPdfPageInput[] = [];
    let least = dpi;
    try {
      const pdf = await doc.art.whole();
      for (const [i, n] of list.entries()) {
        if (stop.current) return;
        const pic = await renderPdfPageHighDpi(pdf, n, dpi, format, quality / 100);
        least = Math.min(least, pic.dpi);
        const up = await stageWorkspaceFile(new File([pic.blob], `page ${n}.${pic.ext}`, { type: pic.mimeType }));
        images.push({ page_number: n, staged_path: up.staged_path, width_px: pic.widthPx, height_px: pic.heightPx });
        setDone(i + 1);
      }
      if (stop.current) return;
      setResult(await nexusRpc<PdfImagesExportResult>('pdf_bundle_images', { source_name: doc.name, format, dpi: least, images }));
      if (least < dpi) notify(`The largest page came out at ${least} dots per inch: more does not fit into one picture.`, 'info');
      onMade();
    } catch (e: unknown) {
      notify(said(e, 'The pictures could not be made.'), 'error');
    } finally {
      setDone(null);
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
          <AddMore onFiles={(l) => take(l.map((i) => i.file))} testId="pdf-to-images-file-input" accept=".pdf,application/pdf" label="Another PDF" multiple={false} />
          <GlassButton
            size="sm"
            variant="ghost"
            onClick={() => {
              setRanges('');
              setPicked(picked.size === total ? new Set() : new Set(doc.info.pages.map((p) => p.page_number)));
            }}
          >
            {picked.size === total ? 'Choose none' : 'Choose all'}
          </GlassButton>
        </div>
        <PageGrid
          items={doc.info.pages.map((p) => ({ id: `${doc.id}-${p.page_number}`, label: `Page ${p.page_number}`, n: p.page_number }))}
          onPress={(p) => {
            setRanges('');
            setPicked((s) => {
              const next = new Set(s);
              if (!next.delete(p.n)) next.add(p.n);
              return next;
            });
          }}
          picked={(p) => picked.has(p.n)}
          tileTestId={(i) => `p2i-page-card-${i + 1}`}
          render={(p) => (
            <Paper doc={doc} n={p.n}>
              <span className="md-check pd-check" data-on={picked.has(p.n)}>
                {picked.has(p.n) && <Check className="w-3.5 h-3.5" strokeWidth={3.2} />}
              </span>
            </Paper>
          )}
          foot={(p) => <b>{p.n}</b>}
        />
      </section>
      <aside className="nx-card pd-side">
        <label className="pd-field">
          <span>Pages</span>
          <input
            type="text"
            value={ranges}
            onChange={(e) => {
              setRanges(e.target.value);
              const r = parsePageRangeSpec(e.target.value, total);
              if (!r.error) setPicked(new Set(r.pages));
            }}
            placeholder={picked.size === total ? 'All pages' : `${picked.size} chosen`}
            aria-invalid={Boolean(bad)}
          />
          <small data-tone={bad ? 'bad' : undefined}>{bad ?? 'Write 1-3, 8 or press the pages'}</small>
        </label>
        <div className="pd-field">
          <span>Format</span>
          <SegmentedGlassBar<Format>
            layoutId="p2i-format"
            size="sm"
            fullWidth
            ariaLabel="Format"
            value={format}
            onChange={setFormat}
            options={[
              { id: 'png', label: 'PNG', testId: 'p2i-format-png' },
              { id: 'jpg', label: 'JPG', testId: 'p2i-format-jpg' },
              { id: 'webp', label: 'WEBP', testId: 'p2i-format-webp' },
            ]}
          />
          <small>{{ png: 'Sharp letters, larger files', jpg: 'Small files, best for photos', webp: 'Smallest files, for the web' }[format]}</small>
        </div>
        <div className="pd-field">
          <span>Sharpness</span>
          <SegmentedGlassBar<string>
            layoutId="p2i-sharp"
            size="sm"
            fullWidth
            ariaLabel="Sharpness"
            value={String(dpi)}
            onChange={(v) => setDpi(Number(v))}
            options={SHARP.map((s) => ({ id: String(s.dpi), label: s.label, testId: `p2i-dpi-${s.dpi}` }))}
          />
          <small>
            {SHARP.find((s) => s.dpi === dpi)?.text}
            {first ? `, ${Math.round((first.width_pt * dpi) / 72)} × ${Math.round((first.height_pt * dpi) / 72)} pixels` : ''}
          </small>
        </div>
        {format !== 'png' && (
          <div className="pd-field">
            <span>
              Quality <em>{quality} %</em>
            </span>
            <NexusSlider variant="mechanical" size="sm" min={60} max={100} step={1} value={quality} onChange={setQuality} ariaLabel="Quality" formatValue={(v) => `${v} %`} testId="pdf-encoder-quality" className="w-full" />
          </div>
        )}
        {busy ? (
          <div className="pd-progress" role="status">
            <span>
              Page {Math.min(list.length, (done ?? 0) + 1)} of {list.length}
            </span>
            <button type="button" className="md-link" onClick={() => (stop.current = true)}>
              Stop
            </button>
            <i>
              <b style={{ transform: `scaleX(${(done ?? 0) / Math.max(1, list.length)})` }} />
            </i>
          </div>
        ) : (
          <GlassButton variant="primary" size="lg" className="w-full" testId="run-pdf-to-images-btn" disabled={!picked.size || Boolean(bad)} onClick={() => void run()}>
            {picked.size === 1 ? 'Make 1 picture' : `Make ${picked.size} pictures`}
          </GlassButton>
        )}
        {result && (
          <>
            <ResultBar
              made={
                result.items.length === 1
                  ? { path: result.items[0].output_path, name: result.items[0].filename, size: result.items[0].size_bytes, note: `${result.items[0].width_px} × ${result.items[0].height_px}` }
                  : { path: result.zip_output_path, name: result.zip_filename, size: result.zip_size_bytes, note: `${result.image_count} pictures` }
              }
              look={look}
              notify={notify}
              testId="pdf-to-images-result"
              openTestId="p2i-download-zip-btn"
            />
            {result.items.length > 1 && (
              <ul className="pd-parts">
                {result.items.slice(0, 40).map((p) => (
                  <li key={p.output_path}>
                    <button type="button" className="md-link" onClick={() => look({ path: p.output_path, title: p.filename, note: `${p.width_px} × ${p.height_px}`, size: p.size_bytes })}>
                      {p.filename}
                    </button>
                    <small>{formatBytes(p.size_bytes)}</small>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </aside>
    </div>
  );
};
