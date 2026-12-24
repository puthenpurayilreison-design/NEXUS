import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, RotateCw, X } from 'lucide-react';
import type { CompressionPreset, ImagesToPdfResult } from '../../types/nexus';
import { formatBytes, nexusRpc, stageWorkspaceFile } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { extOf } from '../files/bench';
import { AddMore, DropCard } from '../files/DropCard';
import { FileThumb } from '../files/FileThumb';
import { said } from '../files/JobList';
import { openable } from '../../utils/upright';
import { FlipScene } from '../files/Scenes';
import { pagesSaid, stemOf } from './doc';
import { moved, PageGrid, Sheet } from './PageGrid';
import { ResultBar } from './ResultBar';
import type { TabProps } from './types';

interface Pic {
  id: string;
  label: string;
  file: File;
  url: string;
  turn: number;
  /** Size in pixels as the browser shows it. 0 when it cannot. */
  w: number;
  h: number;
  path?: string;
}

type Size = 'a4' | 'letter' | 'fit';
type Way = 'auto' | 'portrait' | 'landscape';

const TAKES = ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'heic', 'heif', 'avif', 'bmp', 'gif', 'tiff', 'tif', 'ico', 'svg'];
const ACCEPT = TAKES.map((e) => `.${e}`).join(',');
const SHEETS = { a4: [595.28, 841.89], letter: [612, 792] } as const;

/** Where the picture lands on its page, by the same rule the engine uses. */
function layout(p: Pic, size: Size, way: Way, margin: number): { pw: number; ph: number; w: number; h: number } {
  const side = p.turn % 180 !== 0;
  const iw = (side ? p.h : p.w) || 3;
  const ih = (side ? p.w : p.h) || 4;
  if (size === 'fit') {
    const k = Math.min(0.75, 1440 / iw, 1440 / ih);
    return { pw: iw * k + 2 * margin, ph: ih * k + 2 * margin, w: iw * k, h: ih * k };
  }
  const [short, long] = SHEETS[size];
  const wide = way === 'landscape' || (way === 'auto' && iw > ih);
  const pw = wide ? long : short;
  const ph = wide ? short : long;
  const k = Math.min((pw - 2 * margin) / iw, (ph - 2 * margin) / ih);
  return { pw, ph, w: iw * k, h: ih * k };
}

let count = 0;

export const PicturesTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [pics, setPics] = useState<Pic[]>([]);
  const [size, setSize] = useState<Size>('a4');
  const [way, setWay] = useState<Way>('auto');
  const [margin, setMargin] = useState(18);
  const [preset, setPreset] = useState<CompressionPreset | 'original'>('balanced');
  const [name, setName] = useState('');
  const [step, setStep] = useState('');
  const [result, setResult] = useState<ImagesToPdfResult | null>(null);
  const list = useRef(pics);
  list.current = pics;
  useEffect(() => () => list.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const add = useCallback(
    (files: File[]) => {
      const good = files.filter((f) => TAKES.includes(extOf(f.name)) || f.type.startsWith('image/'));
      if (!good.length) {
        if (files.length) notify('Only pictures fit here.', 'error');
        return;
      }
      const fresh = good.map((file): Pic => {
        count += 1;
        const id = `p${count}`;
        const url = URL.createObjectURL(file);
        const seen = (from: string) => {
          const img = new Image();
          img.onload = () => setPics((l) => l.map((p) => (p.id === id ? { ...p, w: img.naturalWidth, h: img.naturalHeight } : p)));
          img.src = from;
        };
        // The photo of an iPhone and a scan: the window shows the picture that the engine makes of them.
        void openable(file).then((shown) => {
          if (shown === file) return seen(url);
          const mine = URL.createObjectURL(shown);
          setPics((l) => l.map((p) => (p.id === id ? { ...p, url: mine } : p)));
          URL.revokeObjectURL(url);
          return seen(mine);
        }, (e: unknown) => {
          notify(`${file.name}: ${said(e, 'it could not be opened.')}`, 'error');
          setPics((l) => l.filter((p) => p.id !== id));
        });
        return { id, label: file.name, file, url, turn: 0, w: 0, h: 0 };
      });
      setPics((l) => [...l, ...fresh]);
      setResult(null);
    },
    [notify]
  );
  useEffect(() => {
    if (incoming) add(incoming.files);
  }, [incoming, add]);

  const change = (next: (l: Pic[]) => Pic[]) => {
    setPics(next);
    setResult(null);
  };
  const remove = (p: Pic) => {
    URL.revokeObjectURL(p.url);
    change((l) => l.filter((x) => x.id !== p.id));
  };

  const make = async () => {
    setResult(null);
    try {
      const paths: string[] = [];
      for (const [i, p] of pics.entries()) {
        setStep(`Reading ${i + 1} of ${pics.length}`);
        const path = p.path ?? (await stageWorkspaceFile(p.file)).staged_path;
        paths.push(path);
        if (!p.path) setPics((l) => l.map((x) => (x.id === p.id ? { ...x, path } : x)));
      }
      setStep('Making the PDF');
      const r = await nexusRpc<ImagesToPdfResult>('pdf_images_merge', {
        images: pics.map((p, i) => ({ path: paths[i], rotation_deg: p.turn })),
        output_filename: name.trim() || (pics.length === 1 ? stemOf(pics[0].file.name) : null),
        page_size: size,
        orientation: way,
        margin_pt: margin,
        compress: preset !== 'original',
        compression_preset: preset === 'original' ? null : preset,
      });
      setResult(r);
      onMade();
    } catch (e: unknown) {
      notify(said(e, 'The PDF could not be made.'), 'error');
    } finally {
      setStep('');
    }
  };

  if (!pics.length) {
    return (
      <DropCard
        scene={<FlipScene waiting={over ?? (active ? null : [])} only="image" to="PDF" />}
        title="Drop pictures anywhere on this page"
        text="Every picture becomes a page. Change the order, turn them, and choose the paper."
        over={over !== null}
        onFiles={(l) => add(l.map((i) => i.file))}
        testId="images-pdf-dropzone"
        inputTestId="images-pdf-file-input"
        accept={ACCEPT}
        button="Choose pictures"
      />
    );
  }
  return (
    <div className="pd-work">
      <section className="nx-card pd-main" data-over={over !== null} data-testid="images-pdf-dropzone">
        <div className="fw-bench-head">
          <h3>
            {pagesSaid(pics.length)}
            <small>{formatBytes(pics.reduce((a, p) => a + p.file.size, 0))}</small>
          </h3>
          <AddMore onFiles={(l) => add(l.map((i) => i.file))} testId="images-pdf-file-input" accept={ACCEPT} />
          <GlassButton
            size="sm"
            variant="ghost"
            onClick={() => {
              pics.forEach((p) => URL.revokeObjectURL(p.url));
              change(() => []);
            }}
          >
            Remove all
          </GlassButton>
        </div>
        <PageGrid
          items={pics}
          testId="pdf-page-grid"
          tileTestId={(i) => `pdf-page-card-${i}`}
          onMove={(a, b) => change((l) => moved(l, a, b))}
          render={(p) => {
            const l = layout(p, size, way, margin);
            const side = p.turn % 180 !== 0;
            return (
              <Sheet ratio={l.pw / l.ph} src={null} white>
                {p.w ? (
                  <span className="pd-placed" style={{ width: `${(l.w / l.pw) * 100}%`, height: `${(l.h / l.ph) * 100}%` }}>
                    <img
                      src={p.url}
                      alt=""
                      draggable={false}
                      style={{ width: side ? `${(l.h / l.w) * 100}%` : '100%', height: side ? `${(l.w / l.h) * 100}%` : '100%', transform: `translate(-50%, -50%) rotate(${p.turn}deg)` }}
                    />
                  </span>
                ) : (
                  <FileThumb kind="image" ext={extOf(p.file.name)} />
                )}
              </Sheet>
            );
          }}
          foot={(p, i) => (
            <>
              <b>{i + 1}</b>
              <small title={p.file.name}>{p.file.name}</small>
            </>
          )}
          tools={(p, i) => (
            <>
              <button type="button" data-testid={`pdf-move-left-${i}`} aria-label="Move earlier" title="Earlier" disabled={i === 0} onClick={() => change((l) => moved(l, i, i - 1))}>
                <ArrowLeft className="w-4 h-4" />
              </button>
              <button type="button" data-testid={`pdf-rotate-${i}`} aria-label="Turn to the right" title="Turn" onClick={() => change((l) => l.map((x) => (x.id === p.id ? { ...x, turn: (x.turn + 90) % 360 } : x)))}>
                <RotateCw className="w-4 h-4" />
              </button>
              <button type="button" aria-label={`Remove ${p.file.name}`} title="Remove" onClick={() => remove(p)}>
                <X className="w-4 h-4" />
              </button>
              <button type="button" data-testid={`pdf-move-right-${i}`} aria-label="Move later" title="Later" disabled={i === pics.length - 1} onClick={() => change((l) => moved(l, i, i + 1))}>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}
        />
      </section>
      <aside className="nx-card pd-side">
        <label className="pd-field">
          <span>Name</span>
          <input data-testid="pdf-filename-input" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={pics.length === 1 ? stemOf(pics[0].file.name) : 'Images'} />
        </label>
        <div className="pd-field" data-testid="pdf-page-size">
          <span>Paper</span>
          <SegmentedGlassBar<Size>
            layoutId="pdf-paper"
            size="sm"
            fullWidth
            ariaLabel="Paper"
            value={size}
            onChange={(s) => {
              setSize(s);
              setMargin(s === 'fit' ? 0 : 18);
              setResult(null);
            }}
            options={[
              { id: 'a4', label: 'A4', testId: 'pdf-size-a4' },
              { id: 'letter', label: 'Letter', testId: 'pdf-size-letter' },
              { id: 'fit', label: 'Like the picture', testId: 'pdf-size-fit' },
            ]}
          />
        </div>
        {size !== 'fit' && (
          <div className="pd-field" data-testid="pdf-orientation">
            <span>Direction</span>
            <SegmentedGlassBar<Way>
              layoutId="pdf-direction"
              size="sm"
              fullWidth
              ariaLabel="Direction"
              value={way}
              onChange={(v) => {
                setWay(v);
                setResult(null);
              }}
              options={[
                { id: 'auto', label: 'Automatic', testId: 'pdf-orient-auto' },
                { id: 'portrait', label: 'Upright', testId: 'pdf-orient-portrait' },
                { id: 'landscape', label: 'Wide', testId: 'pdf-orient-landscape' },
              ]}
            />
          </div>
        )}
        <div className="pd-field" data-testid="pdf-margin">
          <span>White border</span>
          <SegmentedGlassBar<'0' | '18' | '36'>
            layoutId="pdf-border"
            size="sm"
            fullWidth
            ariaLabel="White border"
            value={String(margin) as '0' | '18' | '36'}
            onChange={(v) => {
              setMargin(Number(v));
              setResult(null);
            }}
            options={[
              { id: '0', label: 'None', testId: 'pdf-margin-0' },
              { id: '18', label: 'Narrow', testId: 'pdf-margin-18' },
              { id: '36', label: 'Wide', testId: 'pdf-margin-36' },
            ]}
          />
        </div>
        <label className="pd-field">
          <span>Picture quality</span>
          <select className="md-select" value={preset} onChange={(e) => setPreset(e.target.value as CompressionPreset | 'original')} data-testid="pdf-images-quality">
            <option value="original">Original, the largest file</option>
            <option value="high_quality">High, for printing</option>
            <option value="balanced">Balanced, for the screen</option>
            <option value="smallest_size">Low, for sending</option>
          </select>
        </label>
        <GlassButton variant="primary" size="lg" className="w-full" testId="pdf-merge-submit-btn" loading={step !== ''} onClick={() => void make()}>
          {step || 'Make the PDF'}
        </GlassButton>
        {result && (
          <ResultBar
            made={{ path: result.output_path, name: result.filename, size: result.output_pdf_bytes, note: pagesSaid(result.page_count) }}
            look={look}
            notify={notify}
            testId="pdf-merged-ready-banner"
            openTestId="pdf-download-btn"
          />
        )}
      </aside>
    </div>
  );
};
