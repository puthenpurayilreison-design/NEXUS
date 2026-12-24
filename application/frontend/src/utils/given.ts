/**
 * Files that are on this computer already: given from outside the window (right click › Send to, copied in Explorer) or made by
 * another tool. They become File objects like any other. A tool that only passes them on gets one that knows its place, and the
 * engine copies the file itself, whatever its size; a tool that draws them gets the bytes.
 */
import { getFileUrl, nexusRpc } from '../api/client';
import type { ModuleId } from '../types/nexus';
import { standsFor } from './places';

export interface Thing { path: string; name: string; size: number; folder: boolean; files: number; more: boolean }
export interface OnDisk { path: string; name: string; size?: number | null }
const MB = 1024 * 1024;
/** Drawn in the window: above this it would fill the memory. */
const DRAWN = 500 * MB;

/** Tools, and parts of tools, that show the file itself. */
const draws = (module: ModuleId, intent?: string): boolean => module === 'imgworkshop' || module === 'images-pdf' || (module === 'qr' && intent !== 'many') || (module === 'security' && (!intent || intent === 'hide')) || module === 'ai';

const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', heic: 'image/heic', pdf: 'application/pdf', mp4: 'video/mp4', mkv: 'video/x-matroska', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac', txt: 'text/plain', csv: 'text/csv' };
const typeOf = (name: string): string => TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? '';

/** Without its bytes: the size and the place are true. */
function shell(f: OnDisk): File {
  const short = f.name.split('/').pop() || f.name, file = new File([], short, { type: typeOf(short) });
  Object.defineProperty(file, 'size', { value: f.size ?? 0 });
  if (f.name.includes('/')) Object.defineProperty(file, 'webkitRelativePath', { value: f.name });
  return standsFor(file, f.path);
}

/** Everything in the folders that were given, with its way in them. */
export async function opened(things: Thing[]): Promise<{ files: OnDisk[]; more: boolean }> {
  const files: OnDisk[] = [];
  let more = false;
  for (const t of things) {
    if (!t.folder) files.push(t);
    else {
      const r = await nexusRpc<{ files: OnDisk[]; more: boolean }>('given_inside', { path: t.path });
      files.push(...r.files);
      more ||= r.more;
    }
  }
  return { files, more };
}

export async function asFiles(list: OnDisk[], module: ModuleId, intent?: string): Promise<File[]> {
  if (!draws(module, intent)) return list.map(shell);
  if (list.reduce((n, f) => n + (f.size ?? 0), 0) > DRAWN) throw new Error('This is too large to be shown here. Make it smaller first.');
  const out: File[] = [];
  for (const f of list) {
    const r = await fetch(getFileUrl(f.path, true));
    if (!r.ok) throw new Error(`${f.name} is not there any more.`);
    const short = f.name.split('/').pop() || f.name;
    out.push(standsFor(new File([await r.blob()], short, { type: typeOf(short) }), f.path));
  }
  return out;
}
