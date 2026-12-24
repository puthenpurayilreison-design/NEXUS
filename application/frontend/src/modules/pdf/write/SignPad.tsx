/** Sign and write: a signature, drawn with the mouse, a finger or a pen, written in letters, or taken from a photo; kept for the next time. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, Undo2 } from 'lucide-react';
import { nexusRpc } from '../../../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../../../components/GlassUI';
import { SwitchRow } from '../../../components/Rows';
import { PICTURES } from '../../../utils/upright';
import { said, type Notify } from '../../files/JobList';
import { dOf, ink, inkOfName, inkOfPhoto, trimmed, type Point, type Seg } from './ink';

/** Either a drawing (`segs`) or a picture (`url`), with its own size. */
export interface Sign { segs?: Seg[]; url?: string; w: number; h: number; colour: string }
interface Kept { id: string; data: Sign }
type Way = 'draw' | 'type' | 'photo';
export const INKS = ['#101828', '#1d4ed8', '#b91c1c'];
const HANDS = [{ name: 'Caveat', family: 'Caveat Variable' }, { name: 'Dancing Script', family: 'Dancing Script Variable' }, { name: 'Great Vibes', family: 'Great Vibes' }, { name: 'Pacifico', family: 'Pacifico' }];
const W = 640, H = 240;
const colourName = (c: string) => (c === INKS[0] ? 'Black' : c === INKS[1] ? 'Blue' : 'Red');

export const Look: React.FC<{ sign: Sign; className?: string }> = ({ sign, className }) => (sign.url
  ? <img src={sign.url} alt="" className={className} draggable={false} />
  : <svg viewBox={`-2 -2 ${sign.w + 4} ${sign.h + 4}`} className={className} aria-hidden="true"><path d={dOf(sign.segs ?? [])} fill={sign.colour} /></svg>);

export const SignPad: React.FC<{ open: boolean; onClose: () => void; onUse: (s: Sign) => void; notify: Notify }> = ({ open, onClose, onUse, notify }) => {
  const [way, setWay] = useState<Way>('draw'), [colour, setColour] = useState(INKS[0]), [keep, setKeepNow] = useState(() => { try { return localStorage.getItem('nexus-keep-sign') === '1'; } catch { return false; } }), [kept, setKept] = useState<Kept[]>([]);
  const [strokes, setStrokes] = useState<Seg[][]>([]), [name, setName] = useState(''), [hand, setHand] = useState(0), [photo, setPhoto] = useState<{ url: string; w: number; h: number } | null>(null), [busy, setBusy] = useState(false);
  const setKeep = (v: boolean) => { setKeepNow(v); try { localStorage.setItem('nexus-keep-sign', v ? '1' : '0'); } catch { /* only a convenience */ } };
  const pad = useRef<SVGSVGElement>(null), wet = useRef<SVGPathElement>(null), line = useRef<Point[]>([]), input = useRef<HTMLInputElement>(null);
  const load = useCallback(() => void nexusRpc<Kept[]>('pdf_signs').then(setKept).catch(() => setKept([])), []);
  useEffect(() => { if (open) { load(); setStrokes([]); setPhoto(null); setWay('draw'); void import('../../imgworkshop/fonts').catch(() => undefined); } }, [open, load]);

  // The line follows the pen without waiting for React: only the finished stroke is kept in the state.
  const at = (e: PointerEvent | React.PointerEvent): Point => { const b = pad.current!.getBoundingClientRect(); return { x: ((e.clientX - b.left) / b.width) * W, y: ((e.clientY - b.top) / b.height) * H, p: e.pointerType === 'pen' ? e.pressure : 0.5 }; };
  const down = (e: React.PointerEvent) => { if (e.button) return; e.preventDefault(); pad.current!.setPointerCapture(e.pointerId); line.current = [at(e)]; wet.current?.setAttribute('d', dOf(ink(line.current, 4.6))); };
  const move = (e: React.PointerEvent) => { if (!line.current.length) return; const all = e.nativeEvent.getCoalescedEvents?.() ?? []; for (const x of all.length ? all : [e.nativeEvent]) line.current.push(at(x)); wet.current?.setAttribute('d', dOf(ink(line.current, 4.6))); };
  const up = () => { if (!line.current.length) return; const s = ink(line.current, 4.6); line.current = []; wet.current?.setAttribute('d', ''); setStrokes((l) => [...l, s]); };

  const ready = way === 'draw' ? strokes.length > 0 : way === 'type' ? name.trim().length > 0 : photo !== null;
  const use = async () => {
    setBusy(true);
    try {
      let s: Sign;
      if (way === 'draw') { const d = trimmed(strokes.flat()); s = { ...d, colour }; }
      else if (way === 'type') { const n = await inkOfName(name.trim(), HANDS[hand].family, colour); s = { url: n.url, w: n.w, h: n.h, colour }; }
      else s = { ...photo!, colour };
      if (keep) await nexusRpc('pdf_sign_keep', { data: s }).catch((e) => notify(said(e, 'The signature was not kept.'), 'info'));
      onUse(s);
    } catch (e) { notify(said(e, 'This signature could not be used.'), 'error'); }
    setBusy(false);
  };
  const take = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try { const p = await inkOfPhoto(f); setPhoto({ url: p.url, w: p.w, h: p.h }); } catch (e) { notify(said(e, 'This photo could not be read.'), 'error'); }
    setBusy(false);
  };
  return (
    <GlassModal open={open} title="Your signature" onClose={onClose} maxWidth="max-w-2xl" testId="sign-pad" unsaved={strokes.length > 0}>
      <div className="pw-sign">
        {kept.length > 0 && (
          <ul className="pw-kept" data-testid="sign-kept">
            {kept.map((k) => <li key={k.id}><button type="button" data-testid="sign-kept-use" aria-label="Use this signature" onClick={() => onUse(k.data)}><Look sign={k.data} /></button><button type="button" className="nx-icon-btn" aria-label="Delete this signature" onClick={() => void nexusRpc('pdf_sign_drop', { id: k.id }).then(load)}><Trash2 size={14} /></button></li>)}
          </ul>
        )}
        <SegmentedGlassBar<Way> ariaLabel="How" size="sm" value={way} onChange={setWay} options={[{ id: 'draw', label: 'Draw it' }, { id: 'type', label: 'Write it' }, { id: 'photo', label: 'From a photo' }]} />
        {way === 'draw' && (
          <div className="pw-pad">
            <svg ref={pad} viewBox={`0 0 ${W} ${H}`} data-testid="sign-canvas" role="img" aria-label="Sign here" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              <line x1="40" x2={W - 40} y1={H - 58} y2={H - 58} />
              {strokes.map((s, i) => <path key={i} d={dOf(s)} fill={colour} />)}
              <path ref={wet} fill={colour} />
            </svg>
            {!strokes.length && <p>Sign on the line. A finger or a pen works, too.</p>}
            {strokes.length > 0 && <div><button type="button" className="nx-icon-btn" aria-label="Take back the last line" title="Take back the last line" onClick={() => setStrokes((l) => l.slice(0, -1))}><Undo2 size={16} /></button><button type="button" className="nx-icon-btn" aria-label="Clear" title="Clear" onClick={() => setStrokes([])}><Trash2 size={16} /></button></div>}
          </div>
        )}
        {way === 'type' && (
          <div className="pw-type">
            <input className="rw-input" autoFocus data-testid="sign-name" aria-label="Your name" placeholder="Your name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <div role="radiogroup" aria-label="Handwriting">{HANDS.map((x, i) => <button key={x.name} type="button" role="radio" aria-checked={i === hand} onClick={() => setHand(i)} style={{ fontFamily: `"${x.family}"`, color: colour }}>{name.trim() || 'Your name'}</button>)}</div>
          </div>
        )}
        {way === 'photo' && (
          <div className="pw-photo">
            {photo ? <img src={photo.url} alt="Your signature without the paper" /> : <p>A photo of your signature on white paper. The paper is taken away here, on this computer.</p>}
            <GlassButton size="sm" loading={busy} onClick={() => input.current?.click()}><ImagePlus size={15} /> {photo ? 'Another photo' : 'Choose a photo'}</GlassButton>
            <input ref={input} type="file" hidden accept={PICTURES} data-testid="sign-photo" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        )}
        <div className="pw-under">
          {way !== 'photo' && <div className="pw-inks" role="radiogroup" aria-label="Colour of the ink">{INKS.map((c) => <button key={c} type="button" role="radio" aria-checked={c === colour} aria-label={colourName(c)} title={colourName(c)} style={{ background: c }} onClick={() => setColour(c)} />)}</div>}
          <SwitchRow title="Keep it for the next time" note="Only on this computer." on={keep} onChange={setKeep} testId="sign-keep" />
          <GlassButton variant="primary" size="lg" testId="sign-use" disabled={!ready} loading={busy && way !== 'photo'} onClick={() => void use()}>Put it on the page</GlassButton>
        </div>
      </div>
    </GlassModal>
  );
};
