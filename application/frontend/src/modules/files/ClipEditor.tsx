/** The window of the scissors: a piece of a film or a sound, its size, its turn, its speed. Nothing is written here,
 *  the changes happen when the file is converted. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlipHorizontal2, Pause, Play, RotateCw, Volume2, VolumeX } from 'lucide-react';
import { getFileUrl, nexusRpc } from '../../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { Group, Pick as Choose, Row, SwitchRow } from '../../components/Rows';
import { Busy } from '../../components/sea';
import { said as why } from './JobList';
import { clean, clock, seconds, type Edit, type Look } from './edit';
import '../../styles/clip.css';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const FILM_SIZES = [2160, 1440, 1080, 720, 480, 360, 240];
const PICTURE_SIZES = [4000, 2560, 1920, 1280, 800, 400];

/** The strip with its two handles. Arrows move a handle by a tenth of a second, with Shift by one. */
export const Strip: React.FC<{ look: Pick<Look, 'kind' | 'strip' | 'wave'>; long: number; from: number; to: number; at: number; onFrom: (s: number) => void; onTo: (s: number) => void; onAt: (s: number) => void }> = ({ look, long, from, to, at, onFrom, onTo, onAt }) => {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<'from' | 'to' | 'at' | null>(null);
  const move = (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !held.current) return;
    const s = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * long;
    ({ from: onFrom, to: onTo, at: onAt })[held.current](s);
  };
  const grab = (what: 'from' | 'to' | 'at') => (e: React.PointerEvent) => {
    if (e.button) return;
    e.stopPropagation();
    held.current = what;
    box.current?.setPointerCapture(e.pointerId);
    if (what === 'at') move(e);
  };
  const keys = (set: (s: number) => void, now: number) => (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1, PageUp: 10, PageDown: -10 }[e.key];
    if (e.key === 'Home') set(0);
    else if (e.key === 'End') set(long);
    else if (step) set(now + step * (e.shiftKey ? 10 : 1));
    else return;
    e.preventDefault();
  };
  const share = (s: number) => `${(s / long) * 100}%`;
  const handle = (what: 'from' | 'to', now: number, set: (s: number) => void, label: string) => (
    <button
      type="button"
      className="reel-handle"
      data-side={what}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(long * 10) / 10}
      aria-valuenow={Math.round(now * 10) / 10}
      aria-valuetext={clock(now)}
      data-testid={`clip-${what}`}
      style={{ left: share(now) }}
      onPointerDown={grab(what)}
      onKeyDown={keys(set, now)}
    ><i /></button>
  );
  return (
    <div ref={box} className="reel-strip" data-kind={look.kind} data-testid="clip-strip" onPointerDown={grab('at')} onPointerMove={move} onPointerUp={() => { held.current = null; }} onPointerCancel={() => { held.current = null; }}>
      <div className="reel-pictures" aria-hidden="true">
        {look.kind === 'sound'
          ? <svg viewBox={`0 0 ${Math.max(1, look.wave.length) * 4} 60`} preserveAspectRatio="none"><path d={look.wave.map((v, i) => `M${i * 4 + 2} ${30 - Math.max(0.03, v) * 26}V${30 + Math.max(0.03, v) * 26}`).join('')} vectorEffect="non-scaling-stroke" /></svg>
          : look.strip.map((p, i) => <img key={i} src={p} alt="" draggable={false} />)}
      </div>
      <span className="reel-out" style={{ left: 0, width: share(from) }} />
      <span className="reel-out" style={{ left: share(to), right: 0 }} />
      <span className="reel-in" style={{ left: share(from), right: `${100 - (to / long) * 100}%` }} />
      <span className="reel-at" style={{ left: share(Math.min(long, Math.max(0, at))) }} />
      {handle('from', from, onFrom, 'Beginning')}
      {handle('to', to, onTo, 'End')}
    </div>
  );
};

/** A moment written by hand: it takes "1:23", "83" and "1h 2m". */
export const Moment: React.FC<{ label: string; value: number; onChange: (s: number) => void; testId: string }> = ({ label, value, onChange, testId }) => {
  const [text, setText] = useState(clock(value));
  useEffect(() => setText(clock(value)), [value]);
  const keep = () => {
    const s = seconds(text);
    if (s === null) setText(clock(value));
    else onChange(s);
  };
  return (
    <label className="reel-moment">
      <span>{label}</span>
      <input type="text" inputMode="decimal" spellCheck={false} data-testid={testId} value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} onBlur={keep} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); keep(); } }} />
    </label>
  );
};

/** The film itself where the page can play it, single pictures of it where it cannot (MKV, AVI, HEVC). */
const Screen: React.FC<{ path: string; look: Look; e: Edit; from: number; to: number; at: number; playing: boolean; onAt: (s: number) => void; onPlaying: (on: boolean) => void }> = ({ path, look, e, from, to, at, playing, onAt, onPlaying }) => {
  const film = useRef<HTMLVideoElement>(null);
  const [plays, setPlays] = useState(true);
  const [still, setStill] = useState<string | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    const v = film.current;
    if (!v || !plays) return;
    v.playbackRate = Math.min(4, Math.max(0.25, e.speed ?? 1));
    v.muted = Boolean(e.mute);
  }, [e.speed, e.mute, plays]);
  useEffect(() => {
    const v = film.current;
    if (!v || !plays) return;
    if (playing) {
      if (v.currentTime < from - 0.05 || v.currentTime >= to - 0.05) v.currentTime = from;
      void v.play().catch(() => onPlaying(false));
    } else v.pause();
  }, [playing, plays]); // eslint-disable-line react-hooks/exhaustive-deps
  // Moved by hand: the film goes there. While it plays, it is the film that moves the line.
  useEffect(() => {
    const v = film.current;
    if (v && plays && Math.abs(at - seen.current) > 0.02 && v.readyState > 0) v.currentTime = at;
    if (plays || look.kind !== 'film') return undefined;
    let on = true;
    const t = window.setTimeout(() => {
      void nexusRpc<{ picture: string }>('clip_still', { path, at, height: 480 }).then((r) => { if (on) setStill(r.picture); }).catch(() => undefined);
    }, 140);
    return () => { on = false; window.clearTimeout(t); };
  }, [at, plays, path, look.kind]);
  const quarter = (e.turn ?? 0) % 2 === 1;
  const w = quarter ? look.height : look.width, h = quarter ? look.width : look.height;
  const turned = { transform: `rotate(${(e.turn ?? 0) * 90}deg) scaleX(${e.mirror ? -1 : 1}) ${quarter ? `scale(${Math.min(w / h, h / w)})` : ''}` };
  const tell = () => {
    const v = film.current;
    if (!v || v.paused) return;
    seen.current = v.currentTime;
    if (v.currentTime >= to - 0.03) v.currentTime = from; // round and round, as it will be
    onAt(v.currentTime);
  };
  const Tag = look.kind === 'sound' ? 'audio' : 'video';
  return (
    <div className="reel-screen" data-kind={look.kind} data-plays={plays} style={look.kind === 'film' && w && h ? { aspectRatio: `${w} / ${h}` } : undefined}>
      {plays && React.createElement(Tag, { ref: film, src: getFileUrl(path, true), preload: 'auto', playsInline: true, style: look.kind === 'film' ? turned : undefined, onError: () => { setPlays(false); onPlaying(false); }, onTimeUpdate: tell, onEnded: () => { if (film.current) { film.current.currentTime = from; void film.current.play().catch(() => onPlaying(false)); } }, onLoadedMetadata: () => { if (film.current) film.current.currentTime = at; } })}
      {!plays && (look.kind === 'film' ? (still ?? look.strip[0]) && <img src={still ?? look.strip[0]} alt="The film at this moment" style={turned} /> : <p>The sound of this kind of file cannot be played here. The piece is cut all the same.</p>)}
      {plays && <button type="button" className="reel-play" aria-label={playing ? 'Pause' : 'Play the piece'} data-testid="clip-play" onClick={() => onPlaying(!playing)}>{playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}</button>}
    </div>
  );
};

export const ClipEditor: React.FC<{ open: boolean; path: string; name: string; kind: 'film' | 'picture'; preview?: string; value: Edit | undefined; /** The result may last this long. */ most?: number; /** Only where it begins and ends: the rest is chosen for all together. */ pieceOnly?: boolean; onSave: (e: Edit) => void; onClose: () => void }> = ({ open, path, name, kind, preview, value, most, pieceOnly, onSave, onClose }) => {
  const [e, setE] = useState<Edit>(value ?? {});
  const [look, setLook] = useState<Look | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [at, setAt] = useState(value?.from ?? 0);
  const [playing, setPlaying] = useState(false);
  const [seen, setSeen] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!open) return undefined;
    let on = true;
    setE(value ?? {}); setAt(value?.from ?? 0); setBad(null); setPlaying(false);
    if (kind === 'film') {
      setLook(null);
      nexusRpc<Look>('clip_look', { path, pieces: 14 }).then((l) => {
        if (!on) return;
        setLook(l);
        // Too long for what it becomes: a piece of it is proposed.
        if (most && value?.to === undefined && (l.length ?? 0) > most) setE((x) => ({ ...x, to: Math.min(l.length ?? 0, (x.from ?? 0) + 10) }));
      }).catch((x) => { if (on) setBad(why(x, 'This file cannot be looked at.')); });
    }
    return () => { on = false; };
  }, [open, path]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p: Partial<Edit>) => setE((x) => ({ ...x, ...p }));
  const long = look?.length ?? 0, from = Math.min(e.from ?? 0, Math.max(0, long - 0.1)), to = Math.min(e.to ?? long, long || Infinity);
  const setFrom = useCallback((s: number) => { const v = Math.round(Math.min(Math.max(0, s), to - 0.1) * 10) / 10; set({ from: v || undefined }); setAt(v); setPlaying(false); }, [to]);
  const setTo = useCallback((s: number) => { const v = Math.round(Math.max(Math.min(long, s), from + 0.1) * 10) / 10; set({ to: v >= long - 0.05 ? undefined : v }); setAt(Math.max(from, v - 0.05)); setPlaying(false); }, [long, from]);
  const short = look ? Math.min(look.width, look.height) : 0, picture = kind === 'picture';
  const sizes = picture ? PICTURE_SIZES.filter((s) => s < Math.max(seen.w, seen.h)) : FILM_SIZES.filter((s) => s < short);
  const result = Math.max(0, to - from) / (e.speed ?? 1);
  const isFilm = look?.kind === 'film', over = most !== undefined && result > most + 0.5;
  const quarter = (e.turn ?? 0) % 2 === 1;
  // The picture on the left, what can be changed on the right; a sound and a single piece need one column only.
  const two = !pieceOnly && (picture || look?.kind !== 'sound');
  const turnButtons = (
    <Row title="Turn">
      <button type="button" className="rw-btn" data-testid="clip-turn" onClick={() => set({ turn: ((e.turn ?? 0) + 1) % 4 || undefined })}><RotateCw size={15} /> Turn</button>
      <button type="button" className="rw-btn" aria-pressed={Boolean(e.mirror)} data-testid="clip-mirror" onClick={() => set({ mirror: !e.mirror || undefined })}><FlipHorizontal2 size={15} /> Mirror</button>
    </Row>
  );
  const sizeRow = sizes.length > 0 && (
    <Row title={picture ? 'Longer side' : 'Size'} note={picture ? `Now ${seen.w} × ${seen.h}` : `Now ${look?.width} × ${look?.height}`}>
      <Choose testId="clip-size" aria-label="Size" value={e.size ?? ''} onChange={(x) => set({ size: Number(x.target.value) || undefined })}>
        <option value="">As it is</option>
        {sizes.map((s) => <option key={s} value={s}>{picture ? `${s} pixels` : `${s}p`}</option>)}
      </Choose>
    </Row>
  );
  return (
    <GlassModal open={open} title={picture ? 'Change the picture' : look?.kind === 'sound' ? 'Cut the sound' : 'Cut and change'} subtitle={name} onClose={onClose} maxWidth={two ? 'max-w-5xl' : 'max-w-2xl'} testId="clip-editor" unsaved={false}>
      <div className="reel" data-two={two || undefined}>
        <div className="reel-main">
        {picture ? (
          <div className="reel-screen" data-kind="picture">
            {preview ? <img src={preview} alt={name} onLoad={(x) => setSeen({ w: x.currentTarget.naturalWidth, h: x.currentTarget.naturalHeight })} style={{ transform: `rotate(${(e.turn ?? 0) * 90}deg) scaleX(${e.mirror ? -1 : 1}) ${quarter && seen.w ? `scale(${Math.min(seen.w / seen.h, seen.h / seen.w)})` : ''}` }} /> : <p>This kind of picture cannot be shown here. It is changed all the same.</p>}
          </div>
        ) : !look ? (
          <div className="reel-wait" role="status">{bad ? <p>{bad}</p> : <><Busy size={26} /><span>Looking into the file</span></>}</div>
        ) : look.kind === 'other' || !long ? (
          <div className="reel-wait"><p>There is no film and no sound in this file, or it does not say how long it is.</p></div>
        ) : (
          <>
            <Screen path={path} look={look} e={e} from={from} to={to} at={at} playing={playing} onAt={setAt} onPlaying={setPlaying} />
            <Strip look={look} long={long} from={from} to={to} at={at} onFrom={setFrom} onTo={setTo} onAt={(s) => { setAt(Math.round(Math.min(long, Math.max(0, s)) * 100) / 100); setPlaying(false); }} />
            <div className="reel-times">
              <Moment label="From" value={from} onChange={setFrom} testId="clip-from-text" />
              <Moment label="To" value={to} onChange={setTo} testId="clip-to-text" />
              <span className="reel-long" data-testid="clip-long" data-over={over || undefined}><b>{clock(result)}</b> {over ? `is too long, at most ${clock(most ?? 0)}` : `of ${clock(long)}`}</span>
              <button type="button" className="rw-btn" data-testid="clip-here-from" onClick={() => setFrom(at)}>Begin here</button>
              <button type="button" className="rw-btn" data-testid="clip-here-to" onClick={() => setTo(at)}>End here</button>
            </div>
          </>
        )}
        </div>
        <div className="reel-side">
        {!pieceOnly && (picture || (look && look.kind !== 'other')) && (
          <Group>
            {sizeRow}
            {(picture || isFilm) && turnButtons}
            {isFilm && (look?.fps ?? 0) > 12 && (
              <Row title="Pictures a second" note={`Now ${Math.round(look!.fps * 100) / 100}`}>
                <Choose testId="clip-fps" aria-label="Pictures a second" value={e.fps ?? ''} onChange={(x) => set({ fps: Number(x.target.value) || undefined })}>
                  <option value="">As it is</option>
                  {[60, 30, 24, 15, 10].filter((f) => f < look!.fps - 0.5).map((f) => <option key={f} value={f}>{f}</option>)}
                </Choose>
              </Row>
            )}
            {!picture && (
              <Row title="Speed">
                <Choose testId="clip-speed" aria-label="Speed" value={e.speed ?? 1} onChange={(x) => set({ speed: Number(x.target.value) === 1 ? undefined : Number(x.target.value) })}>
                  {SPEEDS.map((s) => <option key={s} value={s}>{s === 1 ? 'As it is' : `${s}×`}</option>)}
                </Choose>
              </Row>
            )}
            {isFilm && look?.sound && (
              <Row title="Sound">
                <SegmentedGlassBar<'on' | 'off'> size="sm" ariaLabel="Sound" layoutId="clip-sound" value={e.mute ? 'off' : 'on'} onChange={(v) => set({ mute: v === 'off' || undefined })} options={[{ id: 'on', label: 'On', icon: <Volume2 size={14} />, testId: 'clip-sound-on' }, { id: 'off', label: 'Off', icon: <VolumeX size={14} />, testId: 'clip-sound-off' }]} />
              </Row>
            )}
            {!picture && look?.sound && !e.mute && <SwitchRow title="Even loudness" note="As loud as other films and songs. Quiet parts can be heard, loud ones do not startle." on={Boolean(e.even)} onChange={(even) => set({ even: even || undefined })} testId="clip-even" />}
          </Group>
        )}
        <footer className="reel-end">
          <GlassButton variant="ghost" testId="clip-reset" onClick={() => { setE({}); setAt(0); setPlaying(false); }}>As it was</GlassButton>
          <GlassButton variant="primary" testId="clip-save" disabled={(!picture && !look) || over} onClick={() => { onSave(clean({ ...e, from: from || undefined, to: e.to === undefined ? undefined : to })); onClose(); }}>Use this</GlassButton>
        </footer>
        </div>
      </div>
    </GlassModal>
  );
};
