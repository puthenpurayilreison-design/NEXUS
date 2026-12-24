/** NEXUS LIVE: the films made from channels: what is planned, what runs, what is there. */
import React, { useEffect, useState } from 'react';
import { CircleDot, Clock, FolderOpen, Play, Square, Trash2, TriangleAlert, X } from 'lucide-react';
import { formatBytes, nexusRpc, revealOutputFile } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { ConfirmDialog, GlassButton } from '../../components/GlassUI';
import { nextActions } from '../../components/NextSteps';
import { QuickLook, type QuickLookItem } from '../../components/QuickLook';
import { Busy } from '../../components/sea';
import { said as why } from '../files/JobList';
import { forgetRecording, runs, stopRecording, useRecordings } from './recordings';
import { minutesOf, timeOf } from './Stage';
import type { Lang, Recording } from './types';

/** One picture of the film, from its middle, made once and kept while NEXUS is open. */
const stills = new Map<string, string>();
const Still: React.FC<{ film: Recording; label: string; onClick: () => void }> = ({ film, label, onClick }) => {
  const path = film.path!, [src, setSrc] = useState(stills.get(path));
  useEffect(() => {
    let on = true;
    if (!stills.has(path)) void nexusRpc<{ picture: string }>('clip_still', { path, at: Math.min(film.secs / 2, 120), height: 108 }).then((r) => { stills.set(path, r.picture); if (on) setSrc(r.picture); }).catch(() => undefined);
    return () => { on = false; };
  }, [path, film.secs]);
  return <button type="button" className="lv-film-ico lv-still" tabIndex={-1} aria-label={label} onClick={onClick}>{src && <img src={src} alt="" />}<Play size={16} fill="currentColor" /></button>;
};

export const Recorded: React.FC<{ lang: Lang; notify: (m: string, tone?: 'success' | 'error' | 'info') => void }> = ({ lang, notify }) => {
  const list = useRecordings();
  const it = lang === 'it', say = (i: string, e: string) => (it ? i : e);
  const [look, setLook] = useState<QuickLookItem | null>(null);
  const [gone, setGone] = useState<Recording | null>(null);
  const no = (e: unknown) => notify(why(e, say('Non è riuscito.', 'It did not work.')), 'error');
  const day = (iso: string) => new Date(iso).toLocaleDateString(it ? 'it-IT' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  if (!list.length) return <p className="vt-none" data-testid="live-recorded-none">{say('Guarda un canale e premi il cerchio per registrarlo. I film finiscono qui.', 'Watch a channel and press the circle to record it. The films land here.')}</p>;
  const open = (r: Recording) => setLook({ path: r.path!, title: r.title ?? r.channel, size: r.bytes });
  const line = (r: Recording) => {
    const from = timeOf(r.starts_at, lang), to = timeOf(r.ends_at, lang), when = `${day(r.starts_at)}, ${from}${to ? ` ${say('alle', 'to')} ${to}` : ''}`;
    if (r.state === 'planned') return `${when}. ${say('NEXUS deve restare aperto.', 'NEXUS has to stay open.')}`;
    if (r.state === 'recording') return [minutesOf(r), formatBytes(r.bytes), to && say(`fino alle ${to}`, `until ${to}`)].filter(Boolean).join(', ');
    if (r.state === 'joining') return say('Metto insieme il film', 'Putting the film together');
    if (r.state === 'done') return [day(r.starts_at), from, minutesOf(r), formatBytes(r.bytes)].join(', ');
    if (r.state === 'cancelled') return say('Fermata', 'Stopped');
    return when;
  };
  return (
    <section className="nx-card lv-films" data-testid="live-recorded">
      <ul>
        {list.map((r) => {
          const Icon = r.state === 'planned' ? Clock : r.state === 'done' ? Play : runs(r) ? CircleDot : r.state === 'cancelled' ? X : TriangleAlert;
          return (
            <li key={r.id} className="dl-row" data-state={r.state} data-testid="live-film">
              {r.state === 'done' && r.path ? <Still film={r} label={say(`Guarda ${r.title ?? r.channel}`, `Watch ${r.title ?? r.channel}`)} onClick={() => open(r)} />
                : <span className="lv-film-ico" aria-hidden="true">{r.state === 'joining' ? <Busy size={18} /> : <Icon size={18} />}</span>}
              <span className="dl-text">
                <strong>{r.title ? `${r.channel}: ${r.title}` : r.channel}</strong>
                <small>{line(r)}</small>
                {r.note && <small className="fw-remark">{r.note}</small>}
              </span>
              {r.state === 'recording' && <GlassButton size="sm" testId="live-film-stop" onClick={() => void stopRecording(r.id).catch(no)}><Square size={13} fill="currentColor" /> {say('Ferma', 'Stop')}</GlassButton>}
              {r.state === 'planned' && <GlassButton size="sm" variant="ghost" testId="live-film-cancel" onClick={() => void stopRecording(r.id).catch(no)}>{say('Annulla', 'Cancel')}</GlassButton>}
              {r.state === 'done' && r.path && <GlassButton size="sm" testId="live-film-open" onClick={() => open(r)}>{say('Guarda', 'Watch')}</GlassButton>}
              {!runs(r) && r.state !== 'planned' && (
                <ActionMenu
                  label={say(`Altro per ${r.channel}`, `More for ${r.channel}`)}
                  actions={[
                    ...(r.state === 'done' && r.path ? [{ id: 'folder', label: say('Mostra nella cartella', 'Show in folder'), icon: FolderOpen, run: () => void revealOutputFile(r.path!).then((ok) => { if (!ok) notify(say('La cartella non si apre.', 'The folder could not be opened.'), 'error'); }) }, ...nextActions({ path: r.path, name: r.path.split(/[\\/]/).pop() ?? r.channel, size: r.bytes }, 'live', notify)] : []),
                    { id: 'forget', label: say('Togli dalla lista', 'Take off the list'), icon: X, apart: true, run: () => void forgetRecording(r.id).catch(no) },
                    ...(r.state === 'done' && r.path ? [{ id: 'delete', label: say('Elimina il film', 'Delete the film'), icon: Trash2, danger: true, run: () => setGone(r) }] : []),
                  ]}
                />
              )}
            </li>
          );
        })}
      </ul>
      <QuickLook item={look} onClose={() => setLook(null)} notify={notify} />
      <ConfirmDialog open={gone !== null} title={say('Eliminare questo film?', 'Delete this film?')} message={say('Va nel Cestino.', 'It goes to the Recycle Bin.')} confirmLabel={say('Elimina', 'Delete')} danger onCancel={() => setGone(null)} onConfirm={() => { const r = gone; setGone(null); if (r?.path) void nexusRpc('live_film_delete', { id: r.id }).then(() => forgetRecording(r.id)).catch(no); }} />
    </section>
  );
};
