/** NEXUS ImgWorkshop › Remove background: drop one picture or many, the background goes on this computer, a slider shows before and
 *  after, a brush puts right what the model got wrong, then save, copy or send it to Poster Studio. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Brush, Copy, FolderOpen, ImageDown, ImageOff, LayoutTemplate, Plus, RotateCcw, X } from 'lucide-react';
import { nexusRpc, openOutputFile, revealOutputFile, stageWorkspaceFile } from '../../api/client';
import { Busy } from '../../components/sea';
import { GlassButton } from '../../components/GlassUI';
import { Pick } from '../../components/Rows';
import { Showcase } from '../../components/Showcase';
import { CutoutScene, LayersScene, PosterScene, TypeScene } from '../../components/showcaseTools';
import { isMotionDisabled } from '../../utils/motion';
import { isPicture, PICTURES } from '../../utils/upright';
import { DropCard } from '../files/DropCard';
import { asList, filesIn, NOT_PICTURE, usePageDrop, type Incoming } from '../files/bench';
import { said, type Notify } from '../files/JobList';
import { warm } from './cutout';
import { add, again, clear, dressed, drop, put, stop, touched, useBench, viewOf, type Piece, type Shape } from './cuts';
import { Touch } from './Touch';

type Backdrop = 'grid' | 'white' | 'black' | 'color';
/** A picture that this window cannot show yet (the engine is opening it) leaves no torn frame meanwhile. */
const blank = (e: React.SyntheticEvent<HTMLImageElement>) => { e.currentTarget.style.visibility = 'hidden'; }, shownAgain = (e: React.SyntheticEvent<HTMLImageElement>) => { e.currentTarget.style.visibility = ''; };
const stemOf = (name: string) => name.replace(/\.[^.]+$/, '') || 'cutout';
/** Shows only the part that is saved. */
const view = (p: Piece, shape: Shape): React.CSSProperties => { if (!p.out || shape === 'whole') return {}; const [x, y, w, h] = viewOf(p.out, shape); return { objectViewBox: `xywh(${x}px ${y}px ${w}px ${h}px)` } as React.CSSProperties; };

export const BgRemover: React.FC<{ notify: Notify; active: boolean; given?: File[] | null; onSend: (blob: Blob, name: string) => void; onPoster?: () => void }> = ({ notify, active, given, onSend, onPoster }) => {
  const bench = useBench(), { list } = bench, one = list.find((p) => p.id === bench.open) ?? null;
  const [at, setAt] = useState(50), [backdrop, setBackdrop] = useState<Backdrop>('grid'), [tint, setTint] = useState('#2f6bff'), [shape, setShape] = useState<Shape>('whole');
  const [over, setOver] = useState<string[] | null>(null), [saved, setSaved] = useState<{ n: number; path: string } | null>(null), [saving, setSaving] = useState<[number, number] | null>(null), [touching, setTouching] = useState(false);
  const stage = useRef<HTMLDivElement>(null), still = isMotionDisabled(), colour = backdrop === 'grid' ? null : backdrop === 'white' ? '#ffffff' : backdrop === 'black' ? '#000000' : tint;
  const out = one?.out ?? null, busy = one?.state === 'working' || one?.state === 'waiting', ready = list.filter((p) => p.out), waiting = list.filter((p) => p.state === 'waiting').length, running = list.some((p) => p.state === 'working');

  useEffect(() => { if (active) warm(); }, [active]);
  // The slider sweeps once, so you see what changed.
  useEffect(() => { if (!out) return undefined; if (still) { setAt(50); return undefined; } setAt(100); const t = window.setTimeout(() => setAt(50), 60); return () => window.clearTimeout(t); }, [out?.url]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSaved(null); setTouching(false); }, [bench.open, out?.url, backdrop, tint, shape, list.length]);

  const take = useCallback((l: Incoming[]) => {
    const files = l.map((i) => i.file).filter(isPicture);
    if (!files.length) notify('Choose a picture: PNG, JPG, WebP…', 'error');
    else add(files.slice(0, 100));
  }, [notify]);
  useEffect(() => { if (given) take(asList(given)); }, [given]); // eslint-disable-line react-hooks/exhaustive-deps
  usePageDrop((dt) => { if (active) void filesIn(dt).then(({ list: l }) => take(l)); }, (t) => active && setOver(t), NOT_PICTURE);
  // Nothing of what was given is a picture: it is said, and the bench is free again.
  useEffect(() => {
    if (!list.length || !list.every((p) => p.empty && p.state === 'failed')) return;
    notify(list.length === 1 ? `${list[0].name}: ${list[0].why}` : 'None of these files is a picture that opens here.', 'error');
    clear();
  }, [list, notify]);
  // A picture copied somewhere else can be pasted straight in.
  useEffect(() => {
    if (!active) return undefined;
    const paste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].filter((x) => x.type.startsWith('image/'));
      if (f.length) { e.preventDefault(); take(asList(f.map((x) => new File([x], x.name || 'pasted.png', { type: x.type })))); }
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [active, take]);

  const slide = (e: React.PointerEvent) => { const r = stage.current?.getBoundingClientRect(); if (r) setAt(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))); };
  const save = async (which: Piece[]) => {
    if (saving) return;
    setSaved(null); setSaving([0, which.length]);
    let n = 0, path = '';
    for (const p of which) {
      try {
        const blob = await dressed(p.out!, shape, colour), name = `${stemOf(p.name)} (cutout).png`, st = await stageWorkspaceFile(new File([blob], name, { type: 'image/png' }));
        path = (await nexusRpc<{ path: string }>('security_keep', { staged_path: st.staged_path, name, place: 'imgworkshop' })).path;
        n += 1; setSaving([n, which.length]);
      } catch (e) { notify(`${p.name}: ${said(e, 'it could not be saved.')}`, 'error'); }
    }
    setSaving(null);
    if (n) setSaved({ n, path });
  };
  const copy = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await dressed(out!, shape, colour) })]); notify('Copied. Paste it anywhere.', 'success'); } catch { notify('It could not be copied here. Save it instead.', 'error'); }
  };

  if (!list.length) {
    return (
      <>
        <DropCard
          scene={<CutScene />}
          title="Drop a picture, or many"
          text="People, products, pets, logos: the background goes away on this computer in a few seconds. Paste with Ctrl+V works too."
          over={over !== null}
          onFiles={take}
          accept={PICTURES}
          button="Choose pictures"
          testId="imgw-bg-drop"
        />
        <Showcase
          label="What ImgWorkshop does"
          testId="imgw-showcase"
          items={[
            { id: 'cut', title: 'Cut out anything', text: 'People, pets, products: the background goes, on this computer.', scene: <CutoutScene />, run: () => document.querySelector<HTMLInputElement>('[data-testid="imgw-bg-drop-input"]')?.click() },
            { id: 'poster', title: 'Posters like Canva', text: 'Templates, layers, magnetic guides, sizes for posts, stories and A4.', scene: <PosterScene />, run: () => onPoster?.() },
            { id: 'type', title: 'Titles by NEXUS AI', text: 'Describe the style: font, colours and effects are chosen.', scene: <TypeScene />, run: () => onPoster?.() },
            { id: 'layers', title: 'Every layer stays editable', text: 'Move, hide, lock, undo. Export PNG, JPG or PDF.', scene: <LayersScene />, run: () => onPoster?.() },
          ]}
        />
      </>
    );
  }

  const backdrops = (
    <div className="iw-backdrops" role="radiogroup" aria-label="Background of the result">
      {(['grid', 'white', 'black', 'color'] as Backdrop[]).map((b) => (
        <button key={b} type="button" role="radio" aria-checked={backdrop === b} data-b={b} aria-label={{ grid: 'Transparent', white: 'White', black: 'Black', color: 'A colour' }[b]} title={{ grid: 'Transparent', white: 'White', black: 'Black', color: 'A colour' }[b]} onClick={() => setBackdrop(b)}>
          {b === 'color' && <input type="color" value={tint} aria-label="Colour" onChange={(e) => { setTint(e.target.value); setBackdrop('color'); }} />}
        </button>
      ))}
    </div>
  );
  const shapes = <Pick value={shape} aria-label="Shape" testId="imgw-bg-shape" onChange={(e) => setShape(e.target.value as Shape)}><option value="whole">As the picture</option><option value="close">Without empty edges</option><option value="square">Square, in the middle</option></Pick>;
  const told = saved && (
    <div className="sx-done" role="status" data-testid="imgw-bg-saved">
      <b>{saved.n === 1 ? 'Saved in NEXUS ImgWorkshop' : `${saved.n} saved in NEXUS ImgWorkshop`}</b>
      {saved.n === 1 && <GlassButton size="sm" variant="secondary" onClick={() => void openOutputFile(saved.path)}>Open</GlassButton>}
      <GlassButton size="sm" variant="ghost" onClick={() => void revealOutputFile(saved.path)}><FolderOpen className="w-4 h-4" /> Show in folder</GlassButton>
    </div>
  );

  if (!one) {
    return (
      <section className="nx-card iw-bg iw-many" data-testid="imgw-bg-many" data-over={over !== null || undefined}>
        <header><div><b>{running || waiting ? `${ready.length} of ${list.length} done` : `${list.length} pictures`}</b>{(running || waiting > 0) && <small>{bench.part > 0 && bench.part < 1 ? `${bench.what} · ${Math.round(bench.part * 100)}%` : 'One after the other, you can go on with something else.'}</small>}</div>{waiting > 0 && <GlassButton size="sm" variant="ghost" testId="imgw-bg-stop" onClick={stop}>Stop here</GlassButton>}{!running && !waiting && <GlassButton size="sm" variant="ghost" testId="imgw-bg-clear" onClick={clear}>Clear</GlassButton>}</header>
        <ul>
          {list.map((p) => (
            <li key={p.id} data-state={p.state} data-testid="imgw-bg-piece">
              <button type="button" className="iw-piece" data-backdrop={p.out ? backdrop : undefined} style={{ '--tint': tint } as React.CSSProperties} disabled={!p.out} aria-label={`Open ${p.name}`} onClick={() => put({ open: p.id })}>
                {p.empty ? <ImageOff size={26} aria-hidden="true" /> : <img src={p.out?.url ?? p.url} alt="" draggable={false} loading="lazy" decoding="async" style={view(p, shape)} onError={blank} onLoad={shownAgain} />}
                {p.state === 'working' && <i className="iw-scan" />}
              </button>
              <span title={p.name}>{p.name}</span>
              {p.state === 'failed' ? <small data-bad title={p.why}>{p.why}</small> : <small>{{ waiting: 'Waiting', working: 'Working…', done: 'Done', failed: '' }[p.state]}</small>}
              {p.state === 'failed' && !p.empty && <button type="button" className="iw-x iw-again" aria-label={`Try ${p.name} again`} title="Try again" onClick={() => again(p.id)}><RotateCcw size={13} /></button>}
              {p.state !== 'working' && <button type="button" className="iw-x" aria-label={`Remove ${p.name}`} title="Remove" onClick={() => drop(p.id)}><X size={13} /></button>}
            </li>
          ))}
          <li><label className="ph-add iw-more" title="More pictures"><Plus size={22} /><input type="file" hidden multiple accept={PICTURES} aria-label="More pictures" data-testid="imgw-bg-more" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; take(asList(l)); }} /></label></li>
        </ul>
        <footer className="iw-do">{backdrops}{shapes}<div className="sx-grow" /><GlassButton variant="primary" testId="imgw-bg-save-all" disabled={!ready.length || saving !== null} loading={saving !== null} onClick={() => void save(ready)}>{saving ? `Saving ${saving[0]} of ${saving[1]}` : <><ImageDown className="w-4 h-4" /> {ready.length > 1 ? `Save all ${ready.length} as PNG` : 'Save as PNG'}</>}</GlassButton></footer>
        {told}
      </section>
    );
  }
  if (touching && out) return <section className="nx-card iw-bg"><Touch before={one.file} url={one.url} after={out.blob} name={one.name} notify={notify} onDone={(b) => { setTouching(false); if (b) void touched(one.id, b); }} /></section>;

  return (
    <section className="nx-card iw-bg" data-testid="imgw-bg-result" data-done={out ? 'true' : undefined}>
      {list.length > 1 && <button type="button" className="vt-link iw-all" data-testid="imgw-bg-all" onClick={() => put({ open: null })}><ArrowLeft size={15} /> All {list.length} pictures</button>}
      <div
        ref={stage}
        className="iw-compare"
        data-backdrop={backdrop}
        style={{ '--at': `${at}%`, '--tint': tint } as React.CSSProperties}
        onPointerDown={(e) => { if (out) { e.currentTarget.setPointerCapture(e.pointerId); slide(e); } }}
        onPointerMove={(e) => { if (out && e.buttons) slide(e); }}
      >
        {!one.empty && <img src={one.url} alt="Before" className="iw-before" draggable={false} style={view(one, shape)} onError={blank} onLoad={shownAgain} />}
        {out && <img src={out.url} alt="After" className="iw-after" draggable={false} data-testid="imgw-bg-after" style={view(one, shape)} />}
        {out && shape === 'whole' && <img key={`lift-${out.url}`} src={out.url} alt="" className="iw-lift" style={{ '--cut': `url("${out.url}")` } as React.CSSProperties} aria-hidden="true" draggable={false} />}
        {out && (
          <div className="iw-handle" role="slider" tabIndex={0} aria-label="Before and after" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at)} onKeyDown={(e) => { if (e.key === 'ArrowLeft') setAt((a) => Math.max(0, a - 5)); if (e.key === 'ArrowRight') setAt((a) => Math.min(100, a + 5)); }}><i /></div>
        )}
        {out && <><span className="iw-tag iw-tag-l">Before</span><span className="iw-tag iw-tag-r">After</span></>}
        {busy && (
          <div className="iw-busy" role="status">
            <div className="iw-scan" aria-hidden />
            <b><Busy size={16} /> {bench.part > 0 && bench.part < 1 ? `${bench.what} · ${Math.round(bench.part * 100)}%` : 'Removing the background…'}</b>
          </div>
        )}
        {one.state === 'failed' && <p className="iw-failed" role="alert">{one.name}: {one.why}</p>}
      </div>

      <div className="iw-bar">
        {backdrops}{out && shapes}
        <span className="iw-name">{one.name}</span>
        <button type="button" className="nx-icon-btn" title="Fix by hand" aria-label="Fix by hand" data-testid="imgw-bg-touch" disabled={!out} onClick={() => setTouching(true)}><Brush size={16} /></button>
        <button type="button" className="nx-icon-btn" title="Again" aria-label="Remove again" disabled={busy} onClick={() => again(one.id)}><RotateCcw size={16} /></button>
        <label className="nx-icon-btn" title="More pictures"><Plus size={17} /><input type="file" hidden multiple accept={PICTURES} aria-label="More pictures" data-testid="imgw-bg-more" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; take(asList(l)); }} /></label>
        <button type="button" className="nx-icon-btn" title="Close this picture" aria-label="Close this picture" onClick={() => drop(one.id)}><X size={16} /></button>
      </div>

      <footer className="iw-do">
        <GlassButton variant="ghost" disabled={!out} onClick={() => void copy()}><Copy className="w-4 h-4" /> Copy</GlassButton>
        <GlassButton variant="secondary" testId="imgw-bg-save" disabled={!out || saving !== null} onClick={() => void save([one])}><ImageDown className="w-4 h-4" /> Export PNG</GlassButton>
        <GlassButton variant="primary" testId="imgw-bg-send" disabled={!out} onClick={() => void dressed(out!, shape, colour).then((b) => onSend(b, stemOf(one.name)))}><LayoutTemplate className="w-4 h-4" /> Send to Poster Studio</GlassButton>
      </footer>
      {told}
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
