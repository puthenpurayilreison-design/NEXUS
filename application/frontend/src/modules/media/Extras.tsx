/** Media Downloader, beside the quality: only a piece of the video, its subtitles, one file for each chapter. */
import React, { useState } from 'react';
import { Check } from 'lucide-react';
import type { MediaExtras, MediaMetadata } from '../../types/nexus';
import { SegmentedGlassBar } from '../../components/GlassUI';
import { Group, Pick, Row, SwitchRow } from '../../components/Rows';
import { clock } from '../files/edit';
import { Moment, Strip } from '../files/ClipEditor';

const KEY = 'nexus.media.subtitles';
const usual = (): string[] => { try { const l: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };
const plain = (lang: string) => lang.split('-')[0];
/** The languages of this person first, then in the order of the page. */
const RANK = ['it', 'en', 'ml'];

export const Extras: React.FC<{ meta: MediaMetadata; audio: boolean; value: MediaExtras; onChange: (e: MediaExtras) => void }> = ({ meta, audio, value, onChange }) => {
  const long = meta.duration_secs ?? 0, chapters = meta.chapters ?? [];
  const [cut, setCut] = useState(value.from !== undefined || value.to !== undefined);
  const [at, setAt] = useState(0);
  const set = (p: MediaExtras) => onChange({ ...value, ...p });
  const from = value.from ?? 0, to = value.to ?? long;
  const last = usual();
  const subs = [...(meta.subtitles ?? [])].sort((a, b) => {
    const rank = (l: string) => { const i = [...last, ...RANK].findIndex((x) => plain(x) === plain(l)); return i < 0 ? 99 : i; };
    return rank(a.lang) - rank(b.lang) || Number(a.auto) - Number(b.auto);
  });
  const [all, setAll] = useState(false);
  const shown = all ? subs : subs.slice(0, 6), chosen = value.subtitles ?? [];
  const toggle = (lang: string) => {
    const l = chosen.includes(lang) ? chosen.filter((x) => x !== lang) : [...chosen, lang].slice(0, 12);
    try { localStorage.setItem(KEY, JSON.stringify(l.map(plain))); } catch { /* a private window */ }
    set({ subtitles: l.length ? l : undefined, beside: l.length ? value.beside : undefined });
  };
  const start = (s: number) => { const v = Math.round(Math.min(Math.max(0, s), to - 1) * 10) / 10; set({ from: v || undefined }); setAt(v); };
  const end = (s: number) => { const v = Math.round(Math.max(Math.min(long, s), from + 1) * 10) / 10; set({ to: v >= long - 0.05 ? undefined : v }); setAt(v); };
  const which = chapters.findIndex((c) => Math.abs(c.start - from) < 0.06 && Math.abs(Math.min(c.end, long) - to) < 0.6);
  if (long < 3 && !subs.length && chapters.length < 2) return null;
  return (
    <Group testId="media-extras">
      {long >= 3 && (
        <>
          <SwitchRow title="Only a piece" note={cut && (value.from || value.to) ? `${clock(from)} to ${clock(to)}, ${clock(to - from)} long. It may begin a moment earlier.` : undefined} on={cut} testId="media-piece" onChange={(on) => { setCut(on); set({ from: undefined, to: undefined }); }} />
          {cut && (
            <div className="md-piece">
              <Strip look={{ kind: 'other', strip: [], wave: [] }} long={long} from={from} to={to} at={at} onFrom={start} onTo={end} onAt={setAt} />
              <div>
                <Moment label="From" value={from} onChange={start} testId="media-piece-from" />
                <Moment label="To" value={to} onChange={end} testId="media-piece-to" />
                {chapters.length > 1 && (
                  <Pick testId="media-piece-chapter" aria-label="A chapter" value={which} onChange={(e) => { const c = chapters[Number(e.target.value)]; if (c) { set({ from: c.start || undefined, to: c.end >= long ? undefined : c.end }); setAt(c.start); } }}>
                    <option value={-1} disabled>A chapter</option>
                    {chapters.map((c, i) => <option key={i} value={i}>{clock(c.start, false)} {c.title || `Chapter ${i + 1}`}</option>)}
                  </Pick>
                )}
              </div>
            </div>
          )}
        </>
      )}
      {subs.length > 0 && !audio && (
        <Row title="Subtitles" stack>
          <div className="md-langs" role="group" aria-label="Languages of the subtitles">
            {shown.map((s) => (
              <button key={s.lang} type="button" aria-pressed={chosen.includes(s.lang)} data-testid={`media-sub-${s.lang}`} title={s.auto ? 'Written by a machine from what is said' : undefined} onClick={() => toggle(s.lang)}>
                {chosen.includes(s.lang) && <Check size={13} strokeWidth={3} />}{s.name}{s.auto && <small>automatic</small>}
              </button>
            ))}
            {subs.length > shown.length && <button type="button" className="md-link" onClick={() => setAll(true)}>{subs.length - shown.length} more</button>}
          </div>
          {chosen.length > 0 && (
            <SegmentedGlassBar<'in' | 'out'> size="sm" layoutId="media-subs-where" ariaLabel="Where the subtitles go" value={value.beside ? 'out' : 'in'} onChange={(v) => set({ beside: v === 'out' || undefined })} options={[{ id: 'in', label: 'Inside the video', testId: 'media-subs-in' }, { id: 'out', label: 'Beside it, as SRT', testId: 'media-subs-out' }]} />
          )}
        </Row>
      )}
      {chapters.length > 1 && !cut && (
        <SwitchRow title="A file for each chapter, too" note={`${chapters.length} chapters, in a folder of their own.`} on={Boolean(value.chapters)} testId="media-chapters" onChange={(on) => set({ chapters: on || undefined })} />
      )}
    </Group>
  );
};
