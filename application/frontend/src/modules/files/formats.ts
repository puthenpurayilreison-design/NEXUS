import type { SupportedFormatsMatrix } from '../../types/nexus';

export type Kind = 'video' | 'audio' | 'image' | 'document' | 'archive' | 'other';

export const KIND_NAME: Record<Kind, string> = {
  video: 'Video',
  audio: 'Audio',
  image: 'Pictures',
  document: 'Documents',
  archive: 'Archives',
  other: 'Other',
};

/** What a format is good for, in a few words. */
export const GOOD_FOR: Record<string, string> = {
  mp4: 'Plays everywhere',
  mkv: 'Keeps every track',
  mov: 'For Apple programs',
  webm: 'For web pages',
  avi: 'For old players',
  gif: 'Short, moves in any chat',
  mp3: 'Plays everywhere',
  m4a: 'Smaller, same sound',
  wav: 'For editing',
  flac: 'Nothing is lost',
  ogg: 'Open format',
  aac: 'Only the sound',
  jpg: 'For photos',
  png: 'Sharp, transparent',
  webp: 'Small, for the web',
  avif: 'Smallest, newer',
  tiff: 'For print',
  bmp: 'Uncompressed',
  pdf: 'Looks the same everywhere',
  docx: 'For Word',
  txt: 'Only the words',
  csv: 'For tables',
  zip: 'Opens everywhere',
  '7z': 'Packs tighter',
  tar: 'For Linux',
};

/** One name per format: ".jpeg" and ".tif" are not formats of their own. */
export function plain(ext: string): string {
  const same: Record<string, string> = { jpeg: 'jpg', jfif: 'jpg', tif: 'tiff', md: 'txt', log: 'txt', tsv: 'csv', oga: 'ogg', aif: 'aiff' };
  return same[ext] ?? ext;
}

export function kindOf(ext: string, m: SupportedFormatsMatrix | null): Kind {
  if (!m || !ext) return 'other';
  return (['video', 'audio', 'image', 'document', 'archive'] as const).find((k) => m[k].includes(ext)) ?? 'other';
}

export interface TargetGroup {
  kind: Kind;
  formats: string[];
}

/** What this file can become, the most likely kind first. `also` keeps its own format: it makes sense when something
 *  else changes, a piece of it or its size. */
export function targetsFor(ext: string, m: SupportedFormatsMatrix | null, also = false): TargetGroup[] {
  if (!m) return [];
  const kind = kindOf(ext, m);
  const order: Exclude<Kind, 'other'>[] =
    kind === 'video' ? ['video', 'audio', 'archive'] : kind === 'other' ? ['archive'] : kind === 'archive' ? ['archive'] : [kind, 'archive'];
  if (ext === 'gif') order.splice(1, 0, 'video');
  return order
    .map((k) => ({ kind: k, formats: m.outputs[k].filter((f) => f !== plain(ext) || (also && k !== 'archive')) }))
    .filter((g) => g.formats.length > 0);
}

const USUAL: Record<Kind, string[]> = {
  video: ['mp4', 'mp3'],
  audio: ['mp3', 'm4a'],
  image: ['jpg', 'png'],
  document: ['pdf', 'docx'],
  archive: ['zip', '7z'],
  other: ['zip'],
};

const KEY = 'nexus.convert.last';

function remembered(): Partial<Record<Kind, string>> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<Kind, string>>) ?? {};
  } catch {
    return {};
  }
}

/** The format chosen last for this kind of file. */
export function rememberTarget(ext: string, target: string, m: SupportedFormatsMatrix | null): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...remembered(), [kindOf(ext, m)]: target }));
  } catch {
    // Private window: the choice lasts as long as the page.
  }
}

export function firstTarget(ext: string, m: SupportedFormatsMatrix | null): string | undefined {
  const all = targetsFor(ext, m).flatMap((g) => g.formats);
  const kind = kindOf(ext, m);
  return [remembered()[kind], ...USUAL[kind]].find((f): f is string => Boolean(f) && all.includes(f as string)) ?? all[0];
}
