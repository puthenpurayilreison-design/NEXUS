/** What is changed in a film, a sound or a picture while it is converted (engine: clip.rs), and how it is said. */

export interface Edit {
  /** Seconds from the beginning. */
  from?: number;
  to?: number;
  /** At most this many pixels: the shorter side of a film, the longer side of a picture. */
  size?: number;
  fps?: number;
  /** Quarter turns to the right. */
  turn?: number;
  mirror?: boolean;
  mute?: boolean;
  /** The same loudness as other films and songs. */
  even?: boolean;
  speed?: number;
}

/** What the engine tells about a film or a sound before it is touched. */
export interface Look {
  kind: 'film' | 'sound' | 'other';
  length: number | null;
  width: number;
  height: number;
  fps: number;
  sound: boolean;
  strip: string[];
  wave: number[];
}

/** 83.4 is "1:23.4", 3725 is "1:02:05". */
export function clock(s: number, tenths = true): string {
  const t = Math.max(0, tenths ? Math.round(s * 10) / 10 : Math.floor(s));
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, rest = t % 60;
  const sec = Math.abs(rest - Math.round(rest)) < 0.05 ? String(Math.round(rest)).padStart(2, '0') : rest.toFixed(1).padStart(4, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** "1:23.4", "1.23,4", "83" or "1h 2m 5s" as seconds; null when it is no time. */
export function seconds(text: string): number | null {
  const t = text.trim().toLowerCase().replace(',', '.');
  const words = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?\s*(?:(\d+(?:\.\d+)?)\s*s?)?$/.exec(t);
  if (/[hms]/.test(t) && words && words[0]) return Number(words[1] ?? 0) * 3600 + Number(words[2] ?? 0) * 60 + Number(words[3] ?? 0);
  if (!/^\d{1,3}(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return null;
  return t.split(':').reduce((sum, x) => sum * 60 + Number(x), 0);
}

export function isEmpty(e?: Edit): boolean {
  return !e || !Object.values(e).some((v) => v != null && v !== false && v !== 0 && !(Array.isArray(v) && !v.length));
}

/** Only what is set, for the engine. */
export function clean(e?: Edit): Edit {
  return Object.fromEntries(Object.entries(e ?? {}).filter(([k, v]) => v != null && v !== false && v !== 0 && !(k === 'speed' && v === 1))) as Edit;
}

/** In a few words, for the row of the file. */
export function said(e: Edit | undefined, film = true): string {
  if (isEmpty(e) || !e) return '';
  const l: string[] = [];
  if (e.from || e.to != null) l.push(e.to != null ? `${clock(e.from ?? 0)} to ${clock(e.to)}` : `from ${clock(e.from ?? 0)}`);
  if (e.size) l.push(film ? `${e.size}p` : `${e.size} pixels`);
  if (e.fps) l.push(`${e.fps} pictures a second`);
  if (e.speed && e.speed !== 1) l.push(`${e.speed}× speed`);
  if (e.turn) l.push('turned');
  if (e.mirror) l.push('mirrored');
  if (e.mute) l.push('no sound');
  if (e.even) l.push('even loudness');
  return l.join(', ');
}
