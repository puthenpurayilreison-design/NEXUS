/** NEXUS ImgWorkshop › Remove background: drop a picture, the background goes on this
 *  computer, a slider shows before and after, then save, copy or send it to Poster Studio. */
import { finish } from '../../utils/finish';
import { Busy } from '../../components/sea';
import { Showcase } from '../../components/Showcase';
import { CutoutScene, LayersScene, PosterScene, TypeScene } from '../../components/showcaseTools';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, FolderOpen, ImageDown, LayoutTemplate, RotateCcw, X } from 'lucide-react';
import { formatBytes, nexusRpc, openOutputFile, revealOutputFile, stageWorkspaceFile } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { DropCard } from '../files/DropCard';
import { asList, filesIn, usePageDrop, type Incoming } from '../files/bench';
import { said } from '../files/JobList';
import { isMotionDisabled } from '../../utils/motion';
import { cutout, warm } from './cutout';

type Notify = (message: string, tone?: 'info' | 'error' | 'success') => void;
type Backdrop = 'grid' | 'white' | 'black' | 'color';
const PICTURE = /\.(png|jpe?g|jfif|webp|bmp|gif|avif)$/i;

export const BgRemover: React.FC<{ notify: Notify; active: boolean; given?: File[] | null; onSend: (blob: Blob, name: string) => void; onPoster?: () => void }> = ({ notify, active, given, onSend, onPoster }) => {
  const [src, setSrc] = useState<{ url: string; name: string; file: File } | null>(null);
  const [out, setOut] = useState<{ url: string; blob: Blob } | null>(null);
  const [busy, setBusy] = useState<{ what: string; part: number } | null>(null);
  const [at, setAt] = useState(50);
  const [backdrop, setBackdrop] = useState<Backdrop>('grid');
  const [tint, setTint] = useState('#2f6bff');
  const [over, setOver] = useState<string[] | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const still = isMotionDisabled();

  useEffect(() => {
    if (active) warm();
  }, [active]);
  useEffect(() => () => {
    if (src) URL.revokeObjectURL(src.url);
  }, [src]);
  useEffect(() => () => {
    if (out) URL.revokeObjectURL(out.url);
  }, [out]);

  const run = useCallback(async (file: File) => {
    setOut(null);
    setSaved(null);
    setBusy({ what: 'Getting ready', part: 0 });
    const started = performance.now();
    try {
      const blob = await cutout(file, (part, what) => setBusy({ what, part }));
      setOut({ url: URL.createObjectURL(blob), blob });
      // The slider sweeps once, so you see what changed.
      setAt(100);
      if (!still) window.setTimeout(() => setAt(50), 60);
      else setAt(50);
      finish({ kind: 'image', title: 'Background removed', text: file.name });
      notify(`Background removed in ${((performance.now() - started) / 1000).toFixed(1)} s.`, 'success');
    } catch (e) {
      notify(said(e, 'The background could not be removed.'), 'error');
    } finally {
      setBusy(null);
    }
  }, [notify, still]);

  const take = useCallback(async (list: Incoming[]) => {
    const f = list.find((i) => PICTURE.test(i.file.name))?.file;
    if (!f) {
      notify('Choose a picture: PNG, JPG, WebP…', 'error');
      return;
    }
    // Looked at before the work begins: a file that is no picture would stay there as an empty frame.
    const opens = await createImageBitmap(f).then((b) => (b.close(), true), () => false);
    if (!opens) {
      notify(`${f.name} is damaged, or it is not a picture.`, 'error');
      return;
    }
    setSrc({ url: URL.createObjectURL(f), name: f.name, file: f });
    void run(f);
  }, [notify, run]);
  useEffect(() => { if (given) void take(asList(given)); }, [given]);
  usePageDrop((dt) => { if (active) void filesIn(dt).then(({ list }) => void take(list)); }, (t) => active && setOver(t));

  // A picture copied somewhere else can be pasted straight in.
  useEffect(() => {
    if (!active) return undefined;
    const paste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (f) void take([{ file: new File([f], f.name || 'pasted.png', { type: f.type }), rel: f.name || 'pasted.png' } as Incoming]);
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [active, take]);

  const slide = (e: React.PointerEvent) => {
    const r = stage.current?.getBoundingClientRect();
    if (!r) return;
    setAt(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
  };
  const stem = src ? src.name.replace(/\.[^.]+$/, '') : 'cutout';

  /** The cutout with the chosen backdrop (none on the grid). */
  const finished = async (): Promise<Blob> => {
    if (!out || backdrop === 'grid') return out!.blob;
    const bmp = await createImageBitmap(out.blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = backdrop === 'white' ? '#ffffff' : backdrop === 'black' ? '#000000' : tint;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made.'))), 'image/png'));
  };

  const save = async () => {
    try {
      const blob = await finished();
      const name = `${stem} (cutout).png`;
      const st = await stageWorkspaceFile(new File([blob], name, { type: 'image/png' }));
      const r = await nexusRpc<{ path: string; name: string }>('security_keep', { staged_path: st.staged_path, name, place: 'imgworkshop' });
      setSaved(r.path);
      notify(`Saved as ${r.name} (${formatBytes(blob.size)}).`, 'success');
    } catch (e) {
      notify(said(e, 'It could not be saved.'), 'error');
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await finished() })]);
      notify('Copied. Paste it anywhere.', 'success');
    } catch {
      notify('It could not be copied here. Save it instead.', 'error');
    }
  };

  if (!src) {
    return (
      <>
        <DropCard
          scene={<CutScene />}
          title="Drop a picture"
          text="People, products, pets, logos: the background goes away on this computer in a few seconds. Paste with Ctrl+V works too."
          over={over !== null}
          onFiles={take}
          accept="image/*"
          button="Choose a picture"
          testId="imgw-bg-drop"
        />
        <Showcase
          label="What ImgWorkshop does"
          testId="imgw-showcase"
          items={[
            { id: 'cut', title: 'Cut out anything', text: 'People, pets, products: the background goes, on this computer.', scene: <CutoutScene />, run: () => document.querySelector<HTMLInputElement>('[data-testid="imgw-bg-drop-input"]')?.click() },
            { id: 'poster', title: 'Posters like Canva', text: 'Layers, magnetic guides, sizes for posts, stories and A4.', scene: <PosterScene />, run: () => onPoster?.() },
            { id: 'type', title: 'Titles by NEXUS AI', text: 'Describe the style: font, colours and effects are chosen.', scene: <TypeScene />, run: () => onPoster?.() },
            { id: 'layers', title: 'Every layer stays editable', text: 'Move, hide, lock, undo. Export PNG, JPG or PDF.', scene: <LayersScene />, run: () => onPoster?.() },
          ]}
        />
      </>
    );
  }

  return (
    <section className="nx-card iw-bg" data-testid="imgw-bg-result" data-done={out ? 'true' : undefined}>
      <div
        ref={stage}
        className="iw-compare"
        data-backdrop={backdrop}
        style={{ '--at': `${at}%`, '--tint': tint } as React.CSSProperties}
        onPointerDown={(e) => { if (out) { e.currentTarget.setPointerCapture(e.pointerId); slide(e); } }}
        onPointerMove={(e) => { if (out && e.buttons) slide(e); }}
      >
        <img src={src.url} alt="Before" className="iw-before" draggable={false} />
        {out && <img src={out.url} alt="After" className="iw-after" draggable={false} data-testid="imgw-bg-after" />}
        {out && <img key={`lift-${out.url}`} src={out.url} alt="" className="iw-lift" style={{ '--cut': `url("${out.url}")` } as React.CSSProperties} aria-hidden="true" draggable={false} />}
        {out && (
          <div
            className="iw-handle"
            role="slider"
            tabIndex={0}
            aria-label="Before and after"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(at)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') setAt((a) => Math.max(0, a - 5));
              if (e.key === 'ArrowRight') setAt((a) => Math.min(100, a + 5));
            }}
          >
            <i />
          </div>
        )}
        {out && <><span className="iw-tag iw-tag-l">Before</span><span className="iw-tag iw-tag-r">After</span></>}
        {busy && (
          <div className="iw-busy" role="status">
            <div className="iw-scan" aria-hidden />
            <b><Busy size={16} /> {busy.part > 0 && busy.part < 1 ? `${busy.what} · ${Math.round(busy.part * 100)}%` : 'Removing the background…'}</b>
          </div>
        )}
      </div>

      <div className="iw-bar">
        <div className="iw-backdrops" role="radiogroup" aria-label="Background of the result">
          {(['grid', 'white', 'black', 'color'] as Backdrop[]).map((b) => (
            <button key={b} type="button" role="radio" aria-checked={backdrop === b} data-b={b} title={{ grid: 'Transparent', white: 'White', black: 'Black', color: 'A colour' }[b]} onClick={() => setBackdrop(b)}>
              {b === 'color' && <input type="color" value={tint} aria-label="Colour" onChange={(e) => { setTint(e.target.value); setBackdrop('color'); }} />}
            </button>
          ))}
        </div>
        <span className="iw-name">{src.name}</span>
        <button type="button" className="nx-icon-btn" title="Again" aria-label="Remove again" disabled={!!busy} onClick={() => void run(src.file)}><RotateCcw size={16} /></button>
        <button type="button" className="nx-icon-btn" title="Another picture" aria-label="Close this picture" onClick={() => { setSrc(null); setOut(null); }}><X size={16} /></button>
      </div>

      <footer className="iw-do">
        <GlassButton variant="ghost" disabled={!out} onClick={() => void copy()}><Copy className="w-4 h-4" /> Copy</GlassButton>
        <GlassButton variant="secondary" testId="imgw-bg-save" disabled={!out} onClick={() => void save()}><ImageDown className="w-4 h-4" /> Export PNG</GlassButton>
        <GlassButton variant="primary" testId="imgw-bg-send" disabled={!out} onClick={() => void finished().then((b) => onSend(b, stem))}><LayoutTemplate className="w-4 h-4" /> Send to Poster Studio</GlassButton>
      </footer>
      {saved && (
        <div className="sx-done" role="status" data-testid="imgw-bg-saved">
          <b>Saved in NEXUS ImgWorkshop</b>
          <GlassButton size="sm" variant="secondary" onClick={() => void openOutputFile(saved)}>Open</GlassButton>
          <GlassButton size="sm" variant="ghost" onClick={() => void revealOutputFile(saved)}><FolderOpen className="w-4 h-4" /> Show in folder</GlassButton>
        </div>
      )}
    </section>
  );
};

const CutScene: React.FC = () => (
  <div className="fw-scene iw-scene" aria-hidden="true">
    <svg viewBox="0 0 220 200" width="220" height="200">
      <defs>
        <pattern id="iw-grid" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" className="iw-sq-a" /><rect width="7" height="7" className="iw-sq-b" /><rect x="7" y="7" width="7" height="7" className="iw-sq-b" /></pattern>
        <linearGradient id="iw-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7cc4ff" /><stop offset="1" stopColor="#3b82f6" /></linearGradient>
        <clipPath id="iw-left"><rect x="30" y="20" width="80" height="160" /></clipPath>
      </defs>
      <rect x="30" y="20" width="160" height="160" rx="18" fill="url(#iw-grid)" />
      <rect x="30" y="20" width="160" height="160" rx="18" fill="url(#iw-sky)" clipPath="url(#iw-left)" className="iw-sky" />
      <circle cx="110" cy="78" r="24" fill="#ffcf9e" />
      <path d="M66 180c4-36 22-58 44-58s40 22 44 58z" fill="#8b5cf6" />
      <line x1="110" y1="14" x2="110" y2="186" stroke="#fff" strokeWidth="3" className="iw-line" />
      <circle cx="110" cy="100" r="11" fill="#fff" className="iw-knob" />
    </svg>
  </div>
);
