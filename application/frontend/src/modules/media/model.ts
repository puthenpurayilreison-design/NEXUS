/** Media Downloader helpers: names of formats and qualities, the last choice, and errors of sites in plain words. */
import type { MediaFormatOption, MediaHistoryEntry, MediaMetadata } from '../../types/nexus';
import { formatBytes } from '../../api/client';
import { fileKind } from '../../components/QuickLook';
import { LANG } from '../../utils/lang';

export type Mode = 'video' | 'audio' | 'image';
export type AudioFormat = 'mp3' | 'm4a' | 'wav';

export interface FormatGroups {
  video: MediaFormatOption[];
  audio: MediaFormatOption[];
  image: MediaFormatOption[];
}

export function groupFormats(meta: MediaMetadata | null): FormatGroups {
  const all = meta?.formats ?? [];
  const video = all.filter((f) => !f.is_audio_only && !f.is_image);
  // The first measured quality is the best one: a second row saying "Best"
  // would be the same file twice.
  const measured = video.some((f) => f.id.startsWith('res-') && f.height);
  return {
    video: measured ? video.filter((f) => f.id !== 'best-mp4') : video,
    audio: all.filter((f) => f.is_audio_only),
    image: all.filter((f) => f.is_image),
  };
}

export const isCollection = (m: MediaMetadata): boolean =>
  m.collection_items.length > 1 || (m.is_playlist && m.collection_items.length > 0);

export const onlyPictures = (m: MediaMetadata): boolean =>
  m.collection_items.length > 0 && m.collection_items.every((c) => c.media_type === 'image');

/* ---- the last choice --------------------------------------------------------- */

export interface Choice {
  mode: 'video' | 'audio';
  /** Highest picture class wanted. `null` is the best there is. */
  ceiling: number | null;
  audio: AudioFormat;
}

const KEY = 'nexus.media.choice';
export const FIRST_CHOICE: Choice = { mode: 'video', ceiling: 1080, audio: 'mp3' };

export function readChoice(): Choice {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Choice> | null;
    if (!c) return FIRST_CHOICE;
    return {
      mode: c.mode === 'audio' ? 'audio' : 'video',
      ceiling: c.ceiling === null || typeof c.ceiling === 'number' ? c.ceiling : 1080,
      audio: c.audio === 'm4a' || c.audio === 'wav' ? c.audio : 'mp3',
    };
  } catch {
    return FIRST_CHOICE;
  }
}

export function keepChoice(c: Choice): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    // Private window: the choice lasts as long as the page.
  }
}

export const classOf = (id: string): number | null => {
  const n = /^res-(\d+)$/.exec(id);
  return n ? Number(n[1]) : null;
};

/** The row to select first: the best one within the last choice. */
export function pickVideo(list: MediaFormatOption[], ceiling: number | null): string {
  if (!list.length) return '';
  const classed = list.filter((f) => classOf(f.id) !== null);
  if (ceiling === null || !classed.length) return list[0].id;
  return (classed.find((f) => (classOf(f.id) ?? 0) <= ceiling) ?? classed[classed.length - 1]).id;
}

/* ---- words for facts ---------------------------------------------------------- */

/** "about 45 MB": an estimate is not written with three digits. */
export function sizeText(f: Pick<MediaFormatOption, 'filesize_bytes' | 'size_is_estimate'>): string {
  const b = f.filesize_bytes;
  if (!b) return '';
  if (!f.size_is_estimate) return formatBytes(b);
  const mb = b / 1048576;
  if (mb >= 1000) return `about ${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 10) return `about ${Math.round(mb)} MB`;
  return mb >= 1 ? `about ${mb.toFixed(1)} MB` : `about ${Math.max(1, Math.round(b / 1024))} KB`;
}

export function pictureFacts(f: MediaFormatOption): string {
  const parts: string[] = [];
  if (f.width && f.height) parts.push(`${f.width} × ${f.height}`);
  if (f.fps) parts.push(`${f.fps} fps`);
  if (f.vcodec) parts.push(f.vcodec);
  return parts.join(', ') || f.label;
}

/** 412 -> "6 h 52 min" style sums for lists. */
export function longDuration(secs: number): string {
  const m = Math.round(secs / 60);
  if (secs < 60) return `${Math.round(secs)} s`;
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

export const hostOf = (url: string): string => {
  try {
    return new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.replace(/^(www|m)\./, '');
  } catch {
    return '';
  }
};

/** The engine's name for "no known site" means nothing to a person. */
export const siteOf = (platform: string, url: string): string =>
  platform && platform !== 'Direct / Web Media' ? platform : hostOf(url) || 'Web';

/* ---- entries ------------------------------------------------------------------- */

export const isActive = (e: MediaHistoryEntry): boolean => e.status === 'queued' || e.status === 'downloading';

export function entryKind(e: MediaHistoryEntry): Mode {
  if (e.audio_only) return 'audio';
  const kind = e.output_path ? fileKind(e.output_path) : null;
  if (kind === 'audio' || kind === 'image') return kind;
  return kind === null && /cover|image|picture/i.test(e.quality) ? 'image' : 'video';
}

/** Percent of the file that is here, or `null` while nothing measures it. */
export function measured(e: MediaHistoryEntry): number | null {
  const phase = e.phase ?? '';
  if (phase === 'smoothing') return e.progress_pct || null;
  return (phase === 'downloading' || phase === 'paused') && e.total_bytes ? (e.progress_pct ?? 0) : null;
}

/** "12.4 of 45.2 MB": the same unit twice is said once. */
export function amount(e: MediaHistoryEntry): string {
  const a = e.downloaded_bytes;
  if (!a) return '';
  const b = e.total_bytes;
  if (!b) return formatBytes(a);
  const [x, u] = formatBytes(a).split(' ');
  const [, v] = formatBytes(b).split(' ');
  return `${u === v ? x : `${x} ${u}`} of ${formatBytes(b)}`;
}

const DAY = 86_400_000;

/** Headings like a photo library: recent days by name, then months. */
export function groupByTime(list: MediaHistoryEntry[], now = new Date()): { title: string; items: MediaHistoryEntry[] }[] {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const out: { title: string; items: MediaHistoryEntry[] }[] = [];
  for (const e of list) {
    const at = new Date(e.completed_at || e.created_at);
    const t = at.getTime();
    const title =
      t >= midnight
        ? 'Today'
        : t >= midnight - DAY
          ? 'Yesterday'
          : t >= midnight - 6 * DAY
            ? 'Last 7 days'
            : at.toLocaleDateString(LANG, {
                month: 'long',
                ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
              });
    const last = out[out.length - 1];
    if (last?.title === title) last.items.push(e);
    else out.push({ title, items: [e] });
  }
  return out;
}

/* ---- links ----------------------------------------------------------------------- */

/** Every web address in a piece of text, once each, in order. */
export function linksIn(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    let u = raw.replace(/[.,;:!?'"»”]+$/, '');
    // A closing bracket belongs to the sentence unless it was opened inside.
    while (/[)\]}]$/.test(u) && (u.match(/[([{]/g)?.length ?? 0) < (u.match(/[)\]}]/g)?.length ?? 0)) u = u.slice(0, -1);
    try {
      const key = new URL(u).toString();
      if (!seen.has(key)) {
        seen.add(key);
        found.push(u);
      }
    } catch {
      // Not an address after all.
    }
  };
  for (const line of text.split(/\s+/)) {
    const parts = line.match(/https?:\/\/[^\s<>"'`|]+?(?=https?:\/\/|[\s<>"'`|]|$)/gi);
    if (parts) parts.forEach(add);
    else if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}\/\S+$/i.test(line)) add(`https://${line}`);
  }
  return found;
}

/* ---- errors ----------------------------------------------------------------------- */

export type Fix = 'retry' | 'update-engine' | 'install-gallery' | 'install-engine' | 'install-ffmpeg' | 'as-file' | null;

export interface Explained {
  title: string;
  text: string;
  fix: Fix;
  /** What the site or the engine really said, when the words above replace it. */
  raw: string | null;
}

// The first rule that matches wins: reasons somebody gave come before guesses.
const NOTHING: Explained = {
  title: 'Nothing to save on this page',
  text: 'NEXUS found no public video, audio or picture. If the link points to a file, save it as a file.',
  fix: 'as-file',
  raw: null,
};

const RULES: [RegExp, string, string, Fix][] = [
  [/install gallery-dl/, 'Read the whole public album', 'Install gallery-dl in Behind the downloader, then read this link again.', 'install-gallery'],
  [/this post is private or needs a login/, 'This post is private or needs a login.', 'NEXUS only downloads public posts.', null],
  [/drm/, 'This media is copy-protected', 'The site uses DRM, and NEXUS does not remove it.', null],
  [/no space|not enough space|disk (is )?full|os error (28|112)\b/, 'The disk is full', 'Free some space, then try again.', 'retry'],
  [/permission denied|access is denied|does not let nexus open|os error (5|13)\b/, 'The folder cannot be written', 'Choose another download folder in Settings, or check what protects this one.', 'retry'],
  [/not a bot/, 'The site wants proof that you are a person', 'It asks this after many requests from one connection. Wait a while and try again. A newer engine is stopped less often.', 'update-engine'],
  [/age[- ]restricted|confirm your age|inappropriate for some users/, 'This one is age-restricted', 'The site shows it only after a sign-in, and NEXUS never signs in.', null],
  [/private|only available to (friends|followers)/, 'This is private', 'Only people chosen by the owner can see it.', null],
  [/log[- ]?in|sign[- ]?in|logged|requires authentication|unauthenticated|cookies|registered users|members[- ]only|subscriber|join this channel/, 'The site asks for a sign-in', 'NEXUS reads public pages only.', null],
  [/in your (country|region|location)|geo[- ]?(restrict|block)/, 'Not available where you are', 'The owner limits the countries where it can be seen.', null],
  [/live (broadcast|event|stream)|not started yet|has just ended|premieres? in/, 'This is a live broadcast', 'It can be saved once it is over and the site has processed it.', 'retry'],
  [/video engine is missing|media engine is not installed|yt-dlp.*(path|install)|until the media engine/, 'The video engine is missing', 'Video sites need it. It comes from the official yt-dlp page and is checked before use.', 'install-engine'],
  [/ffmpeg/, 'FFmpeg is missing', 'It joins video and audio and converts audio.', 'install-ffmpeg'],
  [/removed|deleted|no longer available|unavailable|does not exist|http (error )?(404|410)|not found/, 'It is not there any more', 'It was removed, or the link is incomplete.', 'retry'],
  [/unsupported url|no media|no video|nothing to download|no matching media|could not find/, NOTHING.title, NOTHING.text, NOTHING.fix],
  [/too many requests|http (error )?429|rate[- ]?limit/, 'Too many requests', 'The site is limiting this connection. Try again later.', 'retry'],
  [/did not answer within|stalled|timed? ?out|took too long/, 'The site is not answering', 'It may be busy. Try again in a moment.', 'retry'],
  [/http (error )?(401|403)|forbidden|unable to extract|nsig|signature|player response|sabr|po token/, 'The site refused the download', 'Sites change often. An up-to-date engine usually solves it.', 'update-engine'],
  [/error sending request|no connection to|the connection with|name or service|getaddrinfo|dns|unreachable|connection (was )?(refused|reset|interrupted|aborted|closed)|failed to (fetch|resolve)|certificate|network is/, 'No connection to the site', 'Check the internet connection, then try again.', 'retry'],
  [/valid http|only http and https/, 'That is not a web link', 'Paste the full address, starting with https://', null],
];

export function explain(message: string): Explained {
  const raw = message
    .replace(/^(Network|Validation|Internal|Conversion|File system|Database|Authentication) error: /, '')
    .replace(/^(Media restriction|Resource not found): /, '')
    .trim();
  // NEXUS looked at the page itself and found nothing. What the engine said is
  // worth more only when it names a real obstacle.
  const page = /^No media was found on this page\.\s*(?:The engine says: (.+))?/i.exec(raw);
  if (page) {
    const why = page[1] ? explain(page[1]) : null;
    return why?.raw && why.fix !== 'as-file' && !/any more/.test(why.title) ? why : { ...NOTHING, raw: page[1] ?? null };
  }
  const low = raw.toLowerCase();
  for (const [test, title, text, fix] of RULES) {
    if (test.test(low)) return { title, text, fix, raw };
  }
  return { title: 'That did not work', text: raw || 'The site did not explain why.', fix: 'retry', raw: null };
}
