/** NEXUS LIVE: the wall with one to four channels, and everything that is done to them: pause, sound, the next channel, record,
 *  switch off by itself, small window, full screen. */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ChevronUp, CircleAlert, CircleDot, Heart, Maximize2, Moon, Pause, PictureInPicture2, Play, Square, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { ActionMenu, type MenuAction as Action } from '../../components/ActionMenu';
import { GlassButton } from '../../components/GlassUI';
import { Busy } from '../../components/sea';
import { nexusRpc } from '../../api/client';
import { LANG } from '../../utils/lang';
import { said as why } from '../files/JobList';
import { describeFailure, found } from './failure';
import { record, runs, stopRecording, useRecordings } from './recordings';
import type { EpgNowRow, Lang, LiveChannel, Recording } from './types';
import { close, closeAll, listen, machine, retry, setMuted, setVolume, sleep, toggle, useWall, zap, type ScreenState } from './wall';

export const timeOf = (iso: string | null | undefined, lang: Lang): string => (iso ? new Date(iso).toLocaleTimeString(lang === 'it' ? 'it-IT' : LANG, { hour: '2-digit', minute: '2-digit' }) : '');

/** The film of one screen, wherever this stands on the page. */
export const Film: React.FC<{ id: number }> = ({ id }) => {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    machine(id)?.put(el);
    return () => { const m = machine(id); if (m && m.video.parentElement === el) m.put(null); };
  }, [id]);
  return <div ref={box} className="lv-film" />;
};

/** What each step found, when a channel does not play: which part of the way is broken. */
const Why: React.FC<{ channel: string; lang: Lang }> = ({ channel, lang }) => {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    void nexusRpc<{ summary: string }>('live_channel_diag', { id: channel }).then((d) => { if (on) setText(found(d.summary, lang)); }).catch(() => { if (on) setText(''); });
    return () => { on = false; };
  }, [channel, lang]);
  return <small data-testid="live-diag">{text === null ? <Busy size={14} /> : text}</small>;
};

export const minutesOf = (r: Recording): string => { const s = Math.floor(r.secs); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export const Stage: React.FC<{ lang: Lang; guide: Record<string, EpgNowRow>; list: LiveChannel[]; notify: (m: string, tone?: 'success' | 'error' | 'info') => void; onFavorite: (c: LiveChannel) => void }> = ({ lang, guide, list, notify, onFavorite }) => {
  const wall = useWall(), films = useRecordings();
  const it = lang === 'it', say = (i: string, e: string) => (it ? i : e);
  const box = useRef<HTMLDivElement>(null);
  const [awake, setAwake] = useState(true);
  const timer = useRef(0);
  const wake = useCallback(() => { setAwake(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setAwake(false), 2600); }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Kept while it folds away, so nothing jumps.
  const last = useRef<ScreenState[]>([]);
  if (wall.screens.length) last.current = wall.screens;
  const screens = wall.screens.length ? wall.screens : last.current, many = screens.length > 1;
  const now = wall.screens.find((s) => s.id === wall.loud) ?? wall.screens[0];
  const channel = now ? (list.find((c) => c.id === now.channel.id) ?? now.channel) : null;
  const epg = now ? guide[now.channel.id] : undefined;
  const film = channel ? films.find((r) => r.channel_id === channel.id && runs(r)) : undefined;
  const full = () => { const el = box.current; if (document.fullscreenElement) void document.exitFullscreen(); else void el?.requestFullscreen?.(); };
  const small = async () => { const v = now && machine(now.id)?.video; if (!v) return; try { await v.requestPictureInPicture(); } catch { notify(say('La finestrella si apre quando il canale è partito.', 'The small window opens once the channel plays.'), 'info'); } };
  const take = (how: Parameters<typeof record>[1], later = false) => {
    if (!channel) return;
    record(channel.id, how).then((r) => notify(later ? say(`Registro "${r.title ?? r.channel}" alle ${timeOf(r.starts_at, lang)}. NEXUS deve restare aperto.`, `“${r.title ?? r.channel}” will be recorded at ${timeOf(r.starts_at, lang)}. NEXUS has to stay open.`) : say('Sto registrando.', 'Recording.'), 'success')).catch((e) => notify(why(e, say('Non si può registrare.', 'It cannot be recorded.')), 'error'));
  };
  const ways: Action[] = film
    ? [{ id: 'keep', label: say('Ferma e tieni', 'Stop and keep it'), icon: Square, run: () => void stopRecording(film.id).catch((e) => notify(why(e, ''), 'error')) }, { id: 'drop', label: say('Butta via', 'Throw it away'), icon: Trash2, danger: true, apart: true, run: () => void stopRecording(film.id, false).catch((e) => notify(why(e, ''), 'error')) }]
    : [
        { id: 'open', label: say('Finché non fermo io', 'Until I stop it'), icon: CircleDot, run: () => take({ title: epg?.now?.title }) },
        ...(epg?.now?.stop ? [{ id: 'now', label: say(`Fino alla fine di "${epg.now.title}", ${timeOf(epg.now.stop, lang)}`, `Until “${epg.now.title}” ends, ${timeOf(epg.now.stop, lang)}`), icon: CircleDot, run: () => take({ ends_at: epg.now?.stop, title: epg.now?.title }) }] : []),
        ...[30, 60, 120].map((m, i) => ({ id: `m${m}`, label: m < 60 ? say(`${m} minuti`, `${m} minutes`) : say(m === 60 ? '1 ora' : `${m / 60} ore`, m === 60 ? '1 hour' : `${m / 60} hours`), icon: CircleDot, apart: i === 0, run: () => take({ minutes: m, title: epg?.now?.title }) })),
        ...(epg?.next?.start ? [{ id: 'next', label: say(`Il prossimo: "${epg.next.title}", ${timeOf(epg.next.start, lang)}`, `The next one: “${epg.next.title}”, ${timeOf(epg.next.start, lang)}`), icon: CircleDot, apart: true, run: () => take({ starts_at: epg.next?.start, ends_at: epg.next?.stop, title: epg.next?.title }, true) }] : []),
      ];
  const left = wall.sleep ? Math.max(1, Math.round((wall.sleep.until - Date.now()) / 60_000)) : 0;
  const off: Action[] = [
    ...[15, 30, 60, 90].map((m) => ({ id: `s${m}`, label: say(`Tra ${m} minuti`, `In ${m} minutes`), icon: Moon, run: () => sleep(m) })),
    ...(epg?.now?.stop && Date.parse(epg.now.stop) > Date.now() ? [{ id: 'end', label: say(`Alla fine di "${epg.now.title}"`, `When “${epg.now.title}” ends`), icon: Moon, apart: true, run: () => sleep((Date.parse(epg.now!.stop!) - Date.now()) / 60_000) }] : []),
    ...(wall.sleep ? [{ id: 'on', label: say('Lascia accesa', 'Leave it on'), icon: X, apart: true, run: () => sleep(null) }] : []),
  ];
  const keys = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, [role="menu"]')) return;
    const does: Record<string, () => void> = { ' ': () => toggle(), k: () => toggle(), f: full, m: () => setMuted(!wall.muted), PageDown: () => zap(list, 1), PageUp: () => zap(list, -1), ArrowUp: () => setVolume(Math.min(1, wall.volume + 0.05)), ArrowDown: () => setVolume(Math.max(0, wall.volume - 0.05)) };
    if (e.key === ' ' && e.target !== e.currentTarget) return; // the button under the finger is pressed
    const f = does[e.key];
    if (!f) return;
    e.preventDefault();
    f();
    wake();
  };
  const awakeNow = awake || !now || now.paused || now.status !== 'playing';
  return (
    <div className="lv-open" data-open={wall.screens.length > 0} data-testid="nexus-live-player">
      <div>
        <div ref={box} className="lv-stage" data-many={many || undefined} data-n={screens.length} data-awake={awakeNow} tabIndex={now ? 0 : -1} role="group" aria-label={now?.channel.name} onPointerMove={wake} onPointerLeave={() => setAwake(false)} onKeyDown={keys}>
          <div className="lv-wall">
            {screens.map((s) => (
              <div key={s.id} className="lv-screen" data-loud={many && s.id === wall.loud ? true : undefined} data-testid="live-screen" onClick={() => (s.id === wall.loud ? toggle(s.id) : listen(s.id))} onDoubleClick={full}>
                <Film id={s.id} />
                <AnimatePresence>
                  {(s.status === 'connecting' || s.status === 'buffering') && (
                    <motion.div key="wait" className="lv-mid nx-night" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.2 } }} exit={{ opacity: 0 }}>
                      <Busy size={many ? 24 : 34} /><span>{s.status === 'buffering' ? say('Aspetto la linea', 'Waiting for the line') : s.way === 'engine' ? say('Lo preparo per questo schermo', 'Getting it ready for this screen') : say('Mi collego', 'Connecting')}</span>
                    </motion.div>
                  )}
                  {s.status === 'error' && (
                    <motion.div key="bad" className="lv-mid nx-night" data-bad="true" data-testid={`live-error-kind-${s.failure?.kind ?? 'unknown'}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={(e) => e.stopPropagation()}>
                      <CircleAlert size={many ? 24 : 34} />
                      <strong>{say('Questo canale non parte', 'This channel does not play')}</strong>
                      {!many && <span>{describeFailure(s.failure ?? { kind: 'unknown', transient: false }, lang)}</span>}
                      <GlassButton variant="primary" size={many ? 'sm' : 'md'} onClick={() => retry(s.id)} testId="live-player-retry">{say('Riprova', 'Try again')}</GlassButton>
                      {!many && <Why channel={s.channel.id} lang={lang} />}
                    </motion.div>
                  )}
                </AnimatePresence>
                {many && (
                  <div className="lv-tag nx-night">
                    {s.id === wall.loud && !wall.muted && <Volume2 size={14} />}<b>{s.channel.name}</b>
                    <button type="button" aria-label={say(`Togli ${s.channel.name}`, `Take ${s.channel.name} away`)} title={say('Togli', 'Take away')} data-testid="live-screen-close" onClick={(e) => { e.stopPropagation(); close(s.id); }}><X size={15} /></button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {!many && (
            <div className="lv-top nx-night">
              <div><strong>{now?.channel.name ?? screens[0]?.channel.name}</strong><small>{epg?.now?.title ? `${epg.now.title}, ${timeOf(epg.now.start, lang)}` : say('Nessuna guida per questo canale', 'No guide for this channel')}{epg?.next?.title ? `. ${say('Poi', 'Next')}: ${epg.next.title}` : ''}</small></div>
              <button type="button" aria-label={say('Chiudi', 'Close')} title={say('Chiudi', 'Close')} data-testid="live-player-close" onClick={closeAll}><X size={19} /></button>
            </div>
          )}
          {film && <span className="lv-rec" data-testid="live-recording"><i />{film.state === 'joining' ? say('Metto insieme', 'Finishing') : minutesOf(film)}</span>}
          <div className="lv-bar nx-night">
            <button type="button" data-testid="live-player-pause" aria-label={now?.paused ? say('Riprendi', 'Play') : say('Pausa', 'Pause')} title={say('Pausa (spazio)', 'Pause (space)')} onClick={() => toggle()}>{now?.paused ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}</button>
            {list.length > 1 && <button type="button" data-testid="live-before" aria-label={say('Canale prima', 'Channel before')} title={say('Canale prima (Pag su)', 'Channel before (Page Up)')} onClick={() => zap(list, -1)}><ChevronDown size={21} /></button>}
            {list.length > 1 && <button type="button" data-testid="live-after" aria-label={say('Canale dopo', 'Next channel')} title={say('Canale dopo (Pag giù)', 'Next channel (Page Down)')} onClick={() => zap(list, 1)}><ChevronUp size={21} /></button>}
            <button type="button" aria-label={say('Togli il suono', 'Mute')} aria-pressed={wall.muted} title={say('Togli il suono (M)', 'Mute (M)')} data-testid="live-mute" onClick={() => setMuted(!wall.muted)}>{wall.muted || wall.volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}</button>
            <input type="range" min={0} max={1} step={0.01} value={wall.muted ? 0 : wall.volume} style={{ '--at': `${(wall.muted ? 0 : wall.volume) * 100}%` } as React.CSSProperties} aria-label="Volume" onChange={(e) => setVolume(Number(e.target.value))} />
            <i />
            <ActionMenu label={film ? say('Registrazione', 'Recording') : say('Registra', 'Record')} testId="live-record" className="lv-menu" icon={<CircleDot size={20} data-rec={film ? true : undefined} />} actions={ways} />
            <ActionMenu label={wall.sleep ? say(`Si spegne tra ${left} minuti`, `Goes off in ${left} minutes`) : say('Si spegne da sola', 'Switches off by itself')} testId="live-sleep" className="lv-menu" icon={<Moon size={18} fill={wall.sleep ? 'currentColor' : 'none'} />} actions={off} />
            {channel && <button type="button" className="lv-fav" aria-label={say('Preferito', 'Favourite')} aria-pressed={channel.favorite} title={say('Preferito', 'Favourite')} onClick={() => onFavorite(channel)}><Heart size={18} fill={channel.favorite ? 'currentColor' : 'none'} /></button>}
            {document.pictureInPictureEnabled && <button type="button" data-testid="live-pip" aria-label={say('Finestrella sopra tutto', 'Small window over everything')} title={say('Finestrella sopra tutto', 'Small window over everything')} onClick={() => void small()}><PictureInPicture2 size={18} /></button>}
            <button type="button" aria-label={say('Schermo intero', 'Full screen')} title={say('Schermo intero (F)', 'Full screen (F)')} data-testid="live-full" onClick={full}><Maximize2 size={18} /></button>
            {many && <button type="button" aria-label={say('Chiudi tutto', 'Close all')} title={say('Chiudi tutto', 'Close all')} data-testid="live-player-close" onClick={closeAll}><X size={19} /></button>}
          </div>
        </div>
      </div>
    </div>
  );
};
