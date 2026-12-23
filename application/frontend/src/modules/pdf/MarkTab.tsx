/** PDF Studio, Watermark: text on the pages, exactly as shown, and removal of hidden details. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ImagePlus } from 'lucide-react';
import type { PdfWatermarkCleanResult } from '../../types/nexus';
import { nexusRpc, stageWorkspaceFile } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { NexusSlider } from '../../components/NexusSlider';
import { parsePageRangeSpec } from '../../utils/pdfRenderer';
import { AddMore, DropCard } from '../files/DropCard';
import { said } from '../files/JobList';
import { StampScene } from './StampScene';
import { isPdf, openPdf, pagesSaid, ratioOf, type PdfDoc } from './doc';
import { stampsOf, type Place } from './mark';
import { Paper } from './PageGrid';
import { ResultBar } from './ResultBar';
import type { TabProps } from './types';
import { LANG } from '../../utils/lang';

type Kind = 'text' | 'image' | 'none';

const WORDS = ['CONFIDENTIAL', 'DRAFT', 'COPY', 'DO NOT SHARE'];
const COLOURS: { hex: string; name: string }[] = [
  { hex: '#EF4444', name: 'Red' },
  { hex: '#2563EB', name: 'Blue' },
  { hex: '#64748B', name: 'Grey' },
  { hex: '#0891B2', name: 'Teal' },
  { hex: '#D97706', name: 'Amber' },
  { hex: '#111827', name: 'Black' },
];

export const MarkTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [reading, setReading] = useState('');
  const [n, setN] = useState(1);
  const [kind, setKind] = useState<Kind>('text');
  const [text, setText] = useState('CONFIDENTIAL');
  const [logo, setLogo] = useState<{ file: File; url: string; ratio: number; path: string } | null>(null);
  const [opacity, setOpacity] = useState(28);
  const [turn, setTurn] = useState(45);
  const [scale, setScale] = useState(100);
  const [colour, setColour] = useState('#EF4444');
  const [place, setPlace] = useState<Place>('center');
  const [ranges, setRanges] = useState('');
  const [clean, setClean] = useState(true);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PdfWatermarkCleanResult | null>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const open = useRef<{ doc: PdfDoc | null; logo: string | null }>({ doc: null, logo: null });
  open.current = { doc, logo: logo?.url ?? null };
  useEffect(
    () => () => {
      open.current.doc?.art.close();
      if (open.current.logo) URL.revokeObjectURL(open.current.logo);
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
          open.current.doc?.art.close();
          setDoc(d);
          setN(1);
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
  // A result belongs to the settings it was made with.
  useEffect(() => setResult(null), [kind, text, logo, opacity, turn, scale, colour, place, ranges, clean, title, author, name]);

  const takeLogo = async (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const [up, ratio] = await Promise.all([
        stageWorkspaceFile(file),
        new Promise<number>((ok, no) => {
          const img = new Image();
          img.onload = () => ok(img.naturalWidth / Math.max(1, img.naturalHeight));
          img.onerror = () => no(new Error('This picture cannot be shown.'));
          img.src = url;
        }),
      ]);
      if (logo) URL.revokeObjectURL(logo.url);
      setLogo({ file, url, ratio, path: up.staged_path });
    } catch (e: unknown) {
      URL.revokeObjectURL(url);
      notify(said(e, 'The logo could not be read.'), 'error');
    }
  };

  if (!doc) {
    return (
      <DropCard
        scene={<StampScene active={active && over === null} />}
        title={reading ? `Reading ${reading}` : 'Drop a PDF anywhere on this page'}
        text="Put a word or a logo on its pages, or remove what the file tells about you: author, program, dates."
        over={over !== null}
        onFiles={(l) => take(l.map((i) => i.file))}
        testId="pdf-watermark-dropzone"
        inputTestId="pdf-watermark-file-input"
        accept=".pdf,application/pdf"
        button="Choose a PDF"
      />
    );
  }

  const total = doc.info.page_count;
  const parsed = parsePageRangeSpec(ranges, total);
  const bad = ranges.trim() ? parsed.error : null;
  const marked = !bad && parsed.pages.includes(n);
  const page = doc.info.pages[n - 1];
  const ratio = ratioOf(doc, n);
  const side = page.rotation_deg % 180 !== 0;
  const pw = side ? page.height_pt : page.width_pt;
  const ph = side ? page.width_pt : page.height_pt;
  const stamps = kind === 'none' || (kind === 'image' && !logo) ? [] : stampsOf(pw, ph, place, scale / 100, turn, kind === 'image' ? (logo?.ratio ?? 1) : null);
  const m = doc.info.metadata;
  const found: [string, string][] = (
    [
      ['Title', m.title],
      ['Author', m.author],
      ['Subject', m.subject],
      ['Keywords', m.keywords],
      ['Written with', m.creator],
      ['Made by', m.producer],
      ['Created', when(m.creation_date)],
      ['Changed', when(m.mod_date)],
      ['More details', m.has_xmp_metadata ? 'A second copy of these in XML' : null],
      ...m.custom_keys.map((k): [string, string] => [k, 'A note of another program']),
    ] as [string, string | null][]
  ).filter((r): r is [string, string] => Boolean(r[1]));

  const ready = !bad && (kind === 'none' ? clean : kind === 'text' ? text.trim() !== '' : logo !== null);
  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await nexusRpc<PdfWatermarkCleanResult>('pdf_watermark_clean', {
        source_path: doc.path,
        display_name: doc.name,
        output_filename: name.trim() || null,
        watermark_enabled: kind !== 'none',
        watermark_type: kind === 'image' ? 'image' : 'text',
        text: kind === 'text' ? text.trim() : null,
        logo_staged_path: kind === 'image' ? logo?.path : null,
        opacity: opacity / 100,
        rotation_deg: turn,
        scale: scale / 100,
        color_hex: colour,
        placement: place,
        page_range: ranges.trim() || null,
        strip_metadata: clean,
        clean_title: clean ? title.trim() || null : null,
        clean_author: clean ? author.trim() || null : null,
      });
      setResult(r);
      onMade();
    } catch (e: unknown) {
      notify(said(e, 'It did not work.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pd-work pd-work-mark">
      <section className="nx-card pd-main" data-over={over !== null}>
        <div className="fw-bench-head">
          <h3>
            {pagesSaid(total)}
            <small title={doc.name}>{reading ? `Reading ${reading}` : doc.name}</small>
          </h3>
          <AddMore onFiles={(l) => take(l.map((i) => i.file))} testId="pdf-watermark-file-input" accept=".pdf,application/pdf" label="Another PDF" multiple={false} />
        </div>
        <div className="pd-stage" style={{ aspectRatio: String(Math.max(0.95, ratio)) }}>
          <Paper key={`${doc.id}-${n}`} doc={doc} n={n} side={1000}>
            {marked && stamps.length > 0 && (
              <svg className="pd-marks" viewBox={`0 0 ${pw} ${ph}`} opacity={opacity / 100} aria-hidden="true" data-testid="watermark-preview">
                {stamps.map((s, i) => (
                  <g key={i} transform={`translate(${s.x} ${s.y}) rotate(${-s.turn})`}>
                    {kind === 'image' && logo ? (
                      <image href={logo.url} x={-s.w / 2} y={-s.h / 2} width={s.w} height={s.h} preserveAspectRatio="none" />
                    ) : (
                      <text y={s.size * 0.36} textAnchor="middle" fontSize={s.size} fontWeight="700" fontFamily="Helvetica, Arial, 'Nimbus Sans', sans-serif" fill={colour}>
                        {text.trim()}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
            )}
          </Paper>
        </div>
        {total > 1 && (
          <div className="pd-turner">
            <button type="button" className="nx-icon-btn" aria-label="Page before" disabled={n === 1} onClick={() => setN(n - 1)}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span>
              Page {n} of {total}
              {!marked && kind !== 'none' ? ', no mark here' : ''}
            </span>
            <button type="button" className="nx-icon-btn" aria-label="Next page" disabled={n === total} onClick={() => setN(n + 1)}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>
      <aside className="nx-card pd-side">
        <SegmentedGlassBar<Kind>
          layoutId="mark-kind"
          size="sm"
          fullWidth
          ariaLabel="Watermark"
          value={kind}
          onChange={setKind}
          options={[
            { id: 'text', label: 'Words', testId: 'wm-mode-text' },
            { id: 'image', label: 'Logo', testId: 'wm-mode-image' },
            { id: 'none', label: 'No mark', testId: 'wm-mode-none' },
          ]}
        />
        {kind === 'text' && (
          <div className="pd-field">
            <input data-testid="watermark-text-input" type="text" value={text} maxLength={80} onChange={(e) => setText(e.target.value)} aria-label="Text of the watermark" placeholder="What it should say" />
            <div className="pd-words">
              {WORDS.map((w) => (
                <button key={w} type="button" aria-pressed={text === w} onClick={() => setText(w)}>
                  {w}
                </button>
              ))}
            </div>
          </div>
        )}
        {kind === 'image' && (
          <div className="pd-logo">
            {logo && <img src={logo.url} alt="" />}
            <GlassButton size="sm" variant="secondary" onClick={() => logoInput.current?.click()}>
              <ImagePlus className="w-4 h-4" /> {logo ? 'Another logo' : 'Choose a logo'}
            </GlassButton>
            <input
              ref={logoInput}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              data-testid="watermark-logo-input"
              onChange={(e) => {
                void takeLogo(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {!logo && <small>A PNG without a background looks best.</small>}
          </div>
        )}
        {kind !== 'none' && (
          <>
            <div className="pd-field">
              <span>Place</span>
              <SegmentedGlassBar<Place>
                layoutId="mark-place"
                size="sm"
                fullWidth
                ariaLabel="Place"
                value={place}
                onChange={setPlace}
                options={[
                  { id: 'center', label: 'Middle', testId: 'wm-place-center' },
                  { id: 'tiled', label: 'All over', testId: 'wm-place-tiled' },
                  { id: 'header', label: 'Top', testId: 'wm-place-header' },
                  { id: 'footer', label: 'Bottom', testId: 'wm-place-footer' },
                ]}
              />
            </div>
            <div className="pd-sliders">
              <div className="pd-field">
                <span>
                  Strength <em>{opacity} %</em>
                </span>
                <NexusSlider variant="mechanical" size="sm" min={5} max={100} step={1} value={opacity} onChange={setOpacity} ariaLabel="Strength" formatValue={(v) => `${v} %`} testId="pdf-wm-opacity" className="w-full" />
              </div>
              <div className="pd-field">
                <span>
                  Size <em>{scale} %</em>
                </span>
                <NexusSlider variant="mechanical" size="sm" min={25} max={250} step={5} value={scale} onChange={setScale} ariaLabel="Size" formatValue={(v) => `${v} %`} testId="pdf-wm-scale" className="w-full" />
              </div>
              {(place === 'center' || place === 'tiled') && (
                <div className="pd-field">
                  <span>
                    Angle <em>{turn}°</em>
                  </span>
                  <NexusSlider variant="mechanical" size="sm" min={-90} max={90} step={1} value={turn} onChange={setTurn} ariaLabel="Angle" formatValue={(v) => `${v}°`} centerMark testId="pdf-wm-angle" className="w-full" />
                </div>
              )}
            </div>
            {kind === 'text' && (
              <div className="pd-colours" role="radiogroup" aria-label="Colour">
                {COLOURS.map((c) => (
                  <button key={c.hex} type="button" role="radio" aria-checked={colour.toUpperCase() === c.hex} aria-label={c.name} title={c.name} style={{ background: c.hex }} onClick={() => setColour(c.hex)} />
                ))}
                <label title="Another colour">
                  <input type="color" value={colour} onChange={(e) => setColour(e.target.value)} aria-label="Another colour" />
                </label>
              </div>
            )}
            {total > 1 && (
              <label className="pd-field">
                <span>Only these pages</span>
                <input type="text" value={ranges} onChange={(e) => setRanges(e.target.value)} placeholder="All pages" aria-invalid={Boolean(bad)} data-testid="watermark-range-input" />
                {bad && <small data-tone="bad">{bad}</small>}
              </label>
            )}
          </>
        )}
        <div className="pd-clean">
          <label className="fw-keep">
            <input type="checkbox" data-testid="strip-metadata-checkbox" checked={clean} onChange={(e) => setClean(e.target.checked)} />
            <span>
              Remove hidden details
              <small>{found.length ? `${found.length} found in this file` : 'This file has none'}</small>
            </span>
          </label>
          {found.length > 0 && (
            <dl data-off={!clean}>
              {found.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd title={v}>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {clean && (
            <div className="pd-two">
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New title" aria-label="New title" />
              <input type="text" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="New author" aria-label="New author" />
            </div>
          )}
        </div>
        <label className="pd-field">
          <span>Name</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${doc.name.replace(/\.pdf$/i, '')} ${kind === 'none' ? 'clean' : 'with watermark'}`} />
        </label>
        <GlassButton variant="primary" size="lg" className="w-full" testId="apply-watermark-clean-btn" loading={busy} disabled={!ready} onClick={() => void run()}>
          {kind === 'none' ? 'Save a clean copy' : 'Save with the watermark'}
        </GlassButton>
        {result && (
          <ResultBar
            made={{
              path: result.output_path,
              name: result.filename,
              size: result.output_bytes,
              note: [
                result.watermarked_pages ? `mark on ${pagesSaid(result.watermarked_pages)}` : '',
                clean ? (result.metadata_after.total_populated_fields ? 'your new details inside' : 'no hidden details left') : '',
              ]
                .filter(Boolean)
                .join(', '),
            }}
            look={look}
            notify={notify}
            testId="pdf-watermark-result-banner"
            openTestId="pdf-watermark-download-btn"
          />
        )}
      </aside>
    </div>
  );
};

/** "D:20261216093000+01'00'" in words. */
function when(raw: string | null): string | null {
  if (!raw) return null;
  const d = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(raw);
  if (!d) return raw;
  const date = new Date(Number(d[1]), Number(d[2] ?? 1) - 1, Number(d[3] ?? 1), Number(d[4] ?? 0), Number(d[5] ?? 0));
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleString(LANG, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
