/** PDF Studio, Make smaller: a lighter PDF at the chosen strength. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { CompressionPreset, PdfCompressDirectResult } from '../../types/nexus';
import { formatBytes, nexusRpc } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { ProgressRing } from '../../components/motionKit';
import { isMotionDisabled } from '../../utils/motion';
import { AddMore, DropCard } from '../files/DropCard';
import { FileThumb } from '../files/FileThumb';
import { said } from '../files/JobList';
import { PressScene } from '../files/Scenes';
import { isPdf, openPdf, pagesSaid, type PdfDoc } from './doc';
import { madeActions, openMade } from './ResultBar';
import type { TabProps } from './types';

interface Row {
  id: string;
  file: File;
  share: number;
  doc?: PdfDoc;
  cover?: string;
  busy?: boolean;
  error?: string;
  result?: PdfCompressDirectResult;
}

const STRENGTH: Record<CompressionPreset, { label: string; text: string }> = {
  high_quality: { label: 'Best quality', text: 'For printing. Pictures keep at most 2400 pixels.' },
  balanced: { label: 'Balanced', text: 'For reading on a screen. Pictures keep at most 1600 pixels.' },
  smallest_size: { label: 'Smallest', text: 'For sending. Pictures keep at most 1080 pixels and lose detail.' },
};

let count = 0;

export const SmallerTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [preset, setPreset] = useState<CompressionPreset>('balanced');
  const [busy, setBusy] = useState(false);
  const list = useRef(rows);
  list.current = rows;
  const gone = useRef(new Set<string>());
  const still = isMotionDisabled();
  const patch = (id: string, part: Partial<Row>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...part } : x)));

  const add = useCallback(
    (files: File[]) => {
      const pdfs = files.filter(isPdf);
      if (!pdfs.length) {
        if (files.length) notify('Only PDF files fit here.', 'error');
        return;
      }
      const fresh = pdfs.map((file): Row => {
        count += 1;
        return { id: `s${count}`, file, share: 0 };
      });
      setRows((r) => [...r, ...fresh]);
      void (async () => {
        for (const row of fresh) {
          if (gone.current.has(row.id)) continue;
          try {
            const doc = await openPdf(row.file, (share) => patch(row.id, { share }));
            if (gone.current.has(row.id)) {
              doc.art.close();
              continue;
            }
            patch(row.id, { doc, share: 1 });
            doc.art.page(1, 160).then((cover) => patch(row.id, { cover })).catch(() => undefined);
          } catch (e: unknown) {
            patch(row.id, { error: said(e, 'It could not be read.') });
          }
        }
      })();
    },
    [notify]
  );
  useEffect(() => {
    if (incoming) add(incoming.files);
  }, [incoming, add]);
  useEffect(() => () => list.current.forEach((r) => r.doc?.art.close()), []);

  const reading = rows.filter((r) => !r.doc && !r.error).length;
  // A file that was already made this small is not made a second time.
  const todo = rows.filter((r) => r.doc && r.result?.preset !== preset);
  const start = async () => {
    setBusy(true);
    let ok = 0;
    for (const r of todo) {
      if (gone.current.has(r.id)) continue;
      patch(r.id, { busy: true, error: undefined });
      try {
        const result = await nexusRpc<PdfCompressDirectResult>('pdf_compress_direct', { source_path: r.doc?.path, display_name: r.file.name, preset });
        patch(r.id, { busy: false, result });
        ok += 1;
      } catch (e: unknown) {
        patch(r.id, { busy: false, error: said(e, 'It did not work.') });
      }
    }
    setBusy(false);
    if (ok) onMade();
  };
  const remove = (r: Row) => {
    gone.current.add(r.id);
    r.doc?.art.close();
    setRows((x) => x.filter((y) => y.id !== r.id));
  };

  if (!rows.length) {
    return (
      <DropCard
        scene={<PressScene waiting={over ?? (active ? null : [])} />}
        title="Drop PDFs anywhere on this page"
        text="Pictures inside get smaller, text and links stay as they are. Your original is not changed."
        over={over !== null}
        onFiles={(l) => add(l.map((i) => i.file))}
        testId="pdf-compress-dropzone"
        inputTestId="pdf-compress-file-input"
      />
    );
  }
  return (
    <section className="nx-card fw-bench" data-over={over !== null}>
      <div className="fw-bench-head">
        <h3>
          {rows.length === 1 ? '1 PDF' : `${rows.length} PDFs`}
          <small>{formatBytes(rows.reduce((a, r) => a + r.file.size, 0))}</small>
        </h3>
        <AddMore onFiles={(l) => add(l.map((i) => i.file))} testId="pdf-compress-file-input" />
        <GlassButton size="sm" variant="ghost" disabled={busy} onClick={() => rows.forEach(remove)}>
          Remove all
        </GlassButton>
      </div>
      <ul className="fw-rows">
        <AnimatePresence initial={false} mode="popLayout">
          {rows.map((r) => {
            const res = r.result;
            return (
              <motion.li
                key={r.id}
                layout={still ? false : 'position'}
                initial={still ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={still ? undefined : { opacity: 0, scale: 0.97, transition: { duration: 0.14 } }}
                className="dl-row fw-held"
                data-bad={Boolean(r.error)}
                data-testid={res ? 'pdf-compress-result-banner' : undefined}
              >
                <FileThumb kind="document" ext="pdf" src={r.cover}>
                  {((!r.doc && !r.error) || r.busy) && (
                    <span className="fw-thumb-ring">
                      <ProgressRing value={r.busy || !r.share ? null : r.share * 100} size={28} stroke={3} color="#fff" />
                    </span>
                  )}
                </FileThumb>
                <span className="dl-text">
                  <strong title={res?.filename ?? r.file.name}>{res?.filename ?? r.file.name}</strong>
                  <small>
                    {r.error ??
                      (r.busy
                        ? 'Working on it'
                        : res
                          ? res.saved_bytes > 0
                            ? `${formatBytes(res.compressed_bytes)} now, ${formatBytes(res.original_bytes)} before`
                            : `${formatBytes(res.compressed_bytes)}, it was already as small as it gets`
                          : [r.doc ? pagesSaid(r.doc.info.page_count) : '', formatBytes(r.file.size)].filter(Boolean).join(', '))}
                  </small>
                </span>
                {res && res.saved_bytes > 0 && !r.busy && (
                  <span className="fw-saved">
                    <b>{Math.round(res.reduction_pct)}% smaller</b>
                    <i>
                      <motion.span initial={still ? false : { scaleX: 1 }} animate={{ scaleX: res.compressed_bytes / res.original_bytes }} transition={{ type: 'spring', ...SPRING.move, delay: 0.1 }} />
                    </i>
                  </span>
                )}
                {res && !r.busy && (
                  <span className="md-job-do">
                    <button type="button" className="md-open" data-testid="pdf-compress-download-btn" onClick={() => openMade({ path: res.output_path, name: res.filename, size: res.compressed_bytes }, look, notify)}>
                      Open
                    </button>
                    <ActionMenu label={`More for ${res.filename}`} actions={madeActions({ path: res.output_path, name: res.filename }, notify)} />
                  </span>
                )}
                {!r.busy && (
                  <button type="button" className="nx-icon-btn" aria-label={`Remove ${r.file.name}`} title="Remove" onClick={() => remove(r)}>
                    <X className="w-4 h-4" />
                  </button>
                )}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      <div className="fw-options">
        <div>
          <SegmentedGlassBar<CompressionPreset>
            layoutId="pdf-strength"
            size="sm"
            fullWidth
            ariaLabel="Strength"
            value={preset}
            onChange={setPreset}
            options={(Object.keys(STRENGTH) as CompressionPreset[]).map((id) => ({ id, label: STRENGTH[id].label, testId: `pdf-preset-${id}` }))}
          />
          <p>{STRENGTH[preset].text}</p>
        </div>
      </div>
      <div className="fw-go">
        <GlassButton variant="primary" size="lg" testId="run-pdf-compress-btn" loading={busy} disabled={!todo.length || reading > 0} onClick={() => void start()}>
          {reading > 0 ? `Reading ${rows.length - reading + 1} of ${rows.length}` : !todo.length ? 'Done' : todo.length > 1 ? `Make ${todo.length} PDFs smaller` : 'Make it smaller'}
        </GlassButton>
      </div>
    </section>
  );
};
