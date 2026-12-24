/** System Cleaner › Tidy and Rename: the plan. Nothing here touches a file; the engine checks the plan once more and does it. */
import { LANG } from '../../utils/lang';

export interface OneFile { name: string; size: number; changed: string; taken?: string; by?: 'camera' | 'name' }
export interface Look { path: string; name: string; files: OneFile[]; left: [string, string][]; folders: string[]; more: boolean; careful?: string }
export interface Rule { words: string; folder: string }
export interface Round { id: string; what: 'tidy' | 'rename'; path: string; name: string; count: number; at: string; undone: boolean }
export interface Move { from: string; to: string }
export type How = 'kind' | 'month' | 'year';
export type Kind = 'image' | 'video' | 'audio' | 'document' | 'archive' | 'program' | 'code' | 'model' | 'font' | 'other' | 'date' | 'rule';

const list = (s: string) => s.split(' ');
const KINDS: { id: Kind; en: string; it: string; ends: string[] }[] = [
  { id: 'image', en: 'Pictures', it: 'Immagini', ends: list('jpg jpeg jfif png gif webp avif heic heif bmp tif tiff svg ico raw dng cr2 cr3 nef arw orf rw2 psd ai eps xcf kra') },
  { id: 'video', en: 'Videos', it: 'Video', ends: list('mp4 mkv mov avi webm m4v wmv flv mpg mpeg 3gp ts m2ts vob ogv srt vtt ass') },
  { id: 'audio', en: 'Music', it: 'Musica', ends: list('mp3 flac wav m4a aac ogg oga opus wma aiff mid midi') },
  { id: 'document', en: 'Documents', it: 'Documenti', ends: list('pdf doc docx docm odt rtf txt md pages tex epub mobi azw3 xls xlsx xlsm ods csv tsv numbers ppt pptx odp key xps djvu') },
  { id: 'archive', en: 'Archives', it: 'Archivi', ends: list('zip rar 7z tar gz tgz bz2 xz zst cab') },
  { id: 'program', en: 'Programs', it: 'Programmi', ends: list('exe msi msix appx appinstaller apk xapk dmg pkg deb rpm appimage jar bat cmd ps1 iso img xpi crx') },
  { id: 'code', en: 'Code', it: 'Codice', ends: list('html htm css js mjs ts tsx jsx json xml yml yaml toml py ipynb java kt c h cpp hpp cs rs go php rb sql sh lua swift') },
  { id: 'model', en: '3D', it: '3D', ends: list('stl obj 3mf step stp f3d blend fbx gltf glb dwg dxf skp') },
  { id: 'font', en: 'Fonts', it: 'Font', ends: list('ttf otf woff woff2') },
  { id: 'other', en: 'Other', it: 'Altro', ends: [] },
];
export const endOf = (name: string): string => { const n = name.slice(name.lastIndexOf('/') + 1), d = n.lastIndexOf('.'); return d > 0 ? n.slice(d + 1) : ''; };
export const stemOf = (name: string): string => { const e = endOf(name); return e ? name.slice(0, -e.length - 1) : name; };
export const kindOf = (name: string): Kind => { const e = endOf(name).toLowerCase(); return KINDS.find((k) => k.ends.includes(e))?.id ?? 'other'; };
/** When it was made if a camera or its name says so, or else when it was last changed: the two are never mixed up in words. */
export const dayOf = (f: OneFile): string => f.taken ?? f.changed;
export const LOCAL = LANG.startsWith('it') ? 'it' : 'en';

export interface Group { key: string; folder: string; kind: Kind; files: OneFile[] }
/** Which file goes where. A folder that is there already, in either language, is used again. */
export function groupsOf(look: Look, how: How, rules: Rule[], names: Map<string, string>): Group[] {
  const there = new Map(look.folders.map((f) => [f.toLowerCase(), f])), out = new Map<string, Group>();
  const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const mine = rules.map((r) => ({ ...r, all: r.words.split(',').map((w) => plain(w.trim())).filter(Boolean) })).filter((r) => r.all.length && r.folder.trim());
  for (const f of look.files) {
    const name = plain(f.name), rule = mine.find((r) => r.all.some((w) => name.includes(w)));
    const kind = kindOf(f.name), k = KINDS.find((x) => x.id === kind)!, day = dayOf(f);
    const key = rule ? `r:${rule.folder.trim()}` : how === 'kind' ? kind : how === 'month' ? day.slice(0, 7) : day.slice(0, 4);
    if (!out.has(key)) {
      const wish = rule ? rule.folder.trim() : how === 'kind' ? (there.get(k[LOCAL].toLowerCase()) ?? there.get(k.en.toLowerCase()) ?? there.get(k.it.toLowerCase()) ?? k[LOCAL]) : (there.get(key) ?? key);
      out.set(key, { key, folder: names.get(key) ?? wish, kind: rule ? 'rule' : how === 'kind' ? kind : 'date', files: [] });
    }
    out.get(key)!.files.push(f);
  }
  const order = (g: Group) => (g.kind === 'rule' ? -1 : KINDS.findIndex((k) => k.id === g.kind));
  return [...out.values()].sort((a, b) => (how === 'kind' || a.kind === 'rule' || b.kind === 'rule' ? order(a) - order(b) : b.key.localeCompare(a.key)));
}

/* ---------------------------------------------------------------- names */

export interface Names { pattern: string; find: string; put: string; regex: boolean; exact: boolean; letters: '' | 'lower' | 'upper' | 'words' | 'first'; tidy: boolean; plain: boolean; start: number; step: number; digits: number; small: boolean }
export const FRESH: Names = { pattern: '{name}', find: '', put: '', regex: false, exact: false, letters: '', tidy: false, plain: false, start: 1, step: 1, digits: 0, small: false };
export const TOKENS = [{ id: '{name}', label: 'Old name' }, { id: '{n}', label: 'Number' }, { id: '{date}', label: 'Date' }, { id: '{time}', label: 'Time' }, { id: '{folder}', label: 'Folder' }];

/** The same cleaning the engine does, so that what is shown is what will be. */
export function safeName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200c\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[<>:"/\\|?*]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(t) ? `_${t}` : t;
}
export function findOf(n: Names): RegExp | null {
  if (!n.find) return null;
  return new RegExp(n.regex ? n.find : n.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), n.exact ? 'gu' : 'giu');
}
const upFirst = (w: string) => w.replace(/\p{L}/u, (c) => c.toLocaleUpperCase(LANG));

/** The new name of one file, without what may stand in its way. `i` counts from 0 among `of`. */
export function newName(f: OneFile, i: number, of: number, n: Names, folder: string): string {
  const cut = f.name.lastIndexOf('/') + 1, dir = f.name.slice(0, cut), end = endOf(f.name);
  let t = stemOf(f.name.slice(cut));
  if (n.tidy) {
    t = t.replace(/%20/g, ' ').replace(/[_+]+/g, ' ').replace(/(?<=\p{L})\.(?=\p{L})/gu, ' ').replace(/\s*(?:- (?:copia|copy))+(?: ?\(\d+\))?$/i, '').replace(/(?:\s*\(\d{1,3}\))+$/, '').replace(/^(?:copia di|copy of) /i, '').replace(/\s{2,}/g, ' ').trim();
  }
  if (n.plain) t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
  const re = findOf(n);
  if (re) t = n.regex ? t.replace(re, n.put) : t.replace(re, () => n.put);
  if (n.letters === 'lower') t = t.toLocaleLowerCase(LANG);
  if (n.letters === 'upper') t = t.toLocaleUpperCase(LANG);
  if (n.letters === 'words') t = t.toLocaleLowerCase(LANG).replace(/\p{L}[\p{L}\p{M}'’]*/gu, upFirst);
  if (n.letters === 'first') t = upFirst(t.toLocaleLowerCase(LANG));
  const last = n.start + (of - 1) * n.step, wide = n.digits || Math.max(String(last).length, of > 1 ? 2 : 1), day = dayOf(f), num = String(n.start + i * n.step).padStart(wide, '0');
  const said = n.pattern.replace(/\{(name|n|date|time|folder)\}/g, (_, k: string) => (k === 'name' ? t : k === 'n' ? num : k === 'date' ? day.slice(0, 10) : k === 'time' ? day.slice(11, 19).replace(/:/g, '.') : folder));
  const body = safeName(said);
  return body ? `${dir}${body}${end ? `.${n.small ? end.toLowerCase() : end}` : ''}` : f.name;
}

/** What each file will be called, with the number the engine adds when a name is taken. */
export function renamed(files: OneFile[], n: Names, folder: string, others: string[]): Map<string, string> {
  const leaving = new Set(files.map((f) => f.name.toLowerCase())), taken = new Set<string>(), fixed = new Set(others.map((o) => o.toLowerCase())), out = new Map<string, string>();
  files.forEach((f, i) => {
    const want = newName(f, i, files.length, n, folder), e = endOf(want), s = e ? want.slice(0, -e.length - 1) : want;
    let to = want;
    for (let k = 2; taken.has(to.toLowerCase()) || (fixed.has(to.toLowerCase()) && !leaving.has(to.toLowerCase())); k += 1) to = `${s} (${k})${e ? `.${e}` : ''}`;
    taken.add(to.toLowerCase());
    out.set(f.name, to);
  });
  return out;
}
/** What changed in the middle of a name, to be seen at a glance. */
export function between(a: string, b: string): [string, string, string] {
  let i = 0, j = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j += 1;
  return [b.slice(0, i), b.slice(i, b.length - j), b.slice(b.length - j)];
}
