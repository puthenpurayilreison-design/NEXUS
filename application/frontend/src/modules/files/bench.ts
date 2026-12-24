import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getFileUrl, stageWorkspaceFile } from '../../api/client';
import { offer } from '../../utils/offer';
import { placeOf } from '../../utils/places';
import type { Edit } from './edit';

/** A file as it comes from a drop or a dialog, with its place in the folder. */
/** Files handed over by another page, as if they were dropped here. */
export const asList = (files: File[]): Incoming[] => files.map((file) => ({ file, rel: file.webkitRelativePath || file.name }));
export interface Incoming {
  file: File;
  rel: string;
}

/** A file on the bench: chosen, and on its way to the engine or already there. */
export interface Held {
  id: string;
  name: string;
  rel: string;
  ext: string;
  size: number;
  /** Address of the copy the engine works on. Empty while it is being read. */
  path: string;
  /** How much of it has been read, 0 to 1. */
  share: number;
  error?: string;
  /** A picture can be shown before it was read. */
  preview?: string;
  /** Format it should become. */
  target?: string;
  /** The format was chosen by hand, not proposed. */
  picked?: boolean;
  /** What is changed on the way: a piece of it, its size, its turn. */
  edit?: Edit;
}

export const extOf = (name: string): string => /\.([^./\\]{1,10})$/.exec(name)?.[1].toLowerCase() ?? '';

const SHOWN_BY_BROWSER = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'bmp', 'svg', 'avif', 'ico']);
const AT_ONCE = 2;

/**
 * The files waiting on one page. The list lives outside the page, so opening
 * another tool for a moment does not empty it.
 */
export class Bench {
  private items: Held[] = [];
  private readonly files = new Map<string, File>();
  private readonly stops = new Map<string, AbortController>();
  private readonly readers = new Set<() => void>();
  private running = 0;
  private count = 0;
  private told = false;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.readers.add(fn);
    return () => this.readers.delete(fn);
  };
  readonly get = (): Held[] => this.items;

  private set(items: Held[]): void {
    this.items = items;
    // A folder with thousands of files reports many times a frame.
    if (this.told) return;
    this.told = true;
    window.setTimeout(() => {
      this.told = false;
      this.readers.forEach((r) => r());
    }, 16);
  }

  patch(id: string, part: Partial<Held>): void {
    if (this.items.some((i) => i.id === id)) this.set(this.items.map((i) => (i.id === id ? { ...i, ...part } : i)));
  }

  add(list: Incoming[], target?: (ext: string) => string | undefined): void {
    const fresh = list.map(({ file, rel }): Held => {
      this.count += 1;
      const id = `h${this.count}`;
      const ext = extOf(file.name);
      this.files.set(id, file);
      return {
        id,
        name: file.name,
        rel,
        ext,
        size: file.size,
        path: '',
        share: 0,
        // A picture of 60 MB decoded for a thumbnail costs more than it gives.
        preview: SHOWN_BY_BROWSER.has(ext) && file.size < 40e6 ? (placeOf(file) ? getFileUrl(placeOf(file)!, true) : URL.createObjectURL(file)) : undefined,
        target: target?.(ext),
      };
    });
    this.set([...this.items, ...fresh]);
    this.next();
  }

  /** A file that is named by its place on the disk: nothing is copied. */
  addPath(path: string, target?: (ext: string) => string | undefined, size = 0): void {
    const clean = path.trim().replace(/^"+|"+$/g, '');
    const name = clean.split(/[\\/]/).pop() ?? '';
    if (!name || this.items.some((i) => i.path === clean)) return;
    this.count += 1;
    const ext = extOf(name);
    this.set([...this.items, { id: `h${this.count}`, name, rel: name, ext, size, path: clean, share: 1, target: target?.(ext) }]);
  }

  private next(): void {
    while (this.running < AT_ONCE) {
      const item = this.items.find((i) => !i.path && !i.error && this.files.has(i.id));
      if (!item) return;
      const file = this.files.get(item.id) as File;
      this.files.delete(item.id);
      const stop = new AbortController();
      this.stops.set(item.id, stop);
      this.running += 1;
      let last = 0;
      stageWorkspaceFile(
        file,
        (share) => {
          if (share - last < 0.02) return;
          last = share;
          this.patch(item.id, { share });
        },
        stop.signal
      )
        .then((r) => this.patch(item.id, { path: r.staged_path, size: r.size_bytes, share: 1 }))
        .catch((e: unknown) => {
          if (!stop.signal.aborted) this.patch(item.id, { error: e instanceof Error ? e.message : 'It could not be read.' });
        })
        .finally(() => {
          this.stops.delete(item.id);
          this.running -= 1;
          this.next();
        });
    }
  }

  private drop(gone: Held[]): void {
    for (const i of gone) {
      this.files.delete(i.id);
      this.stops.get(i.id)?.abort();
      if (i.preview) URL.revokeObjectURL(i.preview);
    }
  }

  remove(id: string): void {
    this.drop(this.items.filter((i) => i.id === id));
    this.set(this.items.filter((i) => i.id !== id));
  }

  /** Earlier or later in the list: the order counts when several become one. */
  move(id: string, by: -1 | 1): void {
    const l = [...this.items], i = l.findIndex((x) => x.id === id);
    if (i < 0 || !l[i + by]) return;
    [l[i], l[i + by]] = [l[i + by], l[i]];
    this.set(l);
  }

  clear(): void {
    this.drop(this.items);
    this.set([]);
  }
}

export function useBench(bench: Bench): Held[] {
  return useSyncExternalStore(bench.subscribe, bench.get);
}

/* ---- what was dropped --------------------------------------------------------- */

const asFile = (e: FileSystemFileEntry): Promise<File> => new Promise((ok, no) => e.file(ok, no));

async function walk(entry: FileSystemEntry, base: string, out: Incoming[]): Promise<void> {
  if (entry.isFile) {
    const file = await asFile(entry as FileSystemFileEntry).catch(() => null);
    if (file) out.push({ file, rel: base + entry.name });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // The browser hands out a folder in portions of a hundred.
  for (;;) {
    const part = await new Promise<FileSystemEntry[]>((ok) => reader.readEntries(ok, () => ok([])));
    if (!part.length) return;
    for (const e of part) await walk(e, `${base}${entry.name}/`, out);
  }
}

/** Files of a drop, with everything inside dropped folders. */
export function filesIn(dt: DataTransfer): Promise<{ list: Incoming[]; folder: string | null }> {
  // The list of entries is only readable now, not after the first await.
  const entries = Array.from(dt.items)
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry?.() ?? null);
  const plain = Array.from(dt.files).map((file) => ({ file, rel: file.name }));
  const folders = entries.filter((e): e is FileSystemEntry => Boolean(e?.isDirectory));
  if (!folders.length) return Promise.resolve({ list: plain, folder: null });
  return (async () => {
    const list: Incoming[] = [];
    for (const e of entries) if (e) await walk(e, '', list);
    return { list, folder: folders[0].name };
  })();
}

/** Files of a dialog. A chosen folder brings its own paths. */
export function filesOf(list: FileList | null): { list: Incoming[]; folder: string | null } {
  const all = Array.from(list ?? []).map((file) => ({ file, rel: file.webkitRelativePath || file.name }));
  const top = all[0]?.rel.includes('/') ? all[0].rel.split('/')[0] : null;
  return { list: all, folder: top };
}

/** For `usePageDrop`: everything that says what it is, and is not a picture, or neither a picture nor a PDF. */
export const NOT_PICTURE = /^(?!image\/)/, NOT_PAGE = /^(?!image\/|application\/pdf$)/;

/**
 * The whole page takes what is dropped, so nobody has to aim. `onOver` gets the
 * kinds of the files while they hang over the page, as far as the system tells.
 * `foreign`: kinds that are surely not for this page. When all of them are, the page keeps quiet and "What to do with it?"
 * (`components/DropAnywhere.tsx`) asks, as on a page that takes nothing. The same when `onDrop` answers false.
 */
export function usePageDrop(onDrop: (dt: DataTransfer) => void | false, onOver: (types: string[] | null) => void, foreign?: RegExp): void {
  const ref = useRef({ onDrop, onOver, foreign });
  ref.current = { onDrop, onOver, foreign };
  useEffect(() => {
    let depth = 0;
    const kinds = (e: DragEvent) => Array.from(e.dataTransfer?.items ?? []).filter((i) => i.kind === 'file').map((i) => i.type);
    /** A kind that the system does not know is let through, and looked at by its name once it is let go. */
    const strange = (e: DragEvent) => { const re = ref.current.foreign, all = kinds(e); return Boolean(re) && all.length > 0 && all.every((k) => k !== '' && re!.test(k)); };
    const files = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files') && !strange(e);
    const end = () => {
      depth = 0;
      ref.current.onOver(null);
    };
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      depth += 1;
      if (depth === 1) ref.current.onOver(kinds(e));
    };
    const leave = (e: DragEvent) => {
      if (!files(e)) return;
      depth -= 1;
      if (depth <= 0) end();
    };
    const move = (e: DragEvent) => {
      if (files(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      end();
      if (e.defaultPrevented || !e.dataTransfer || !files(e)) return;
      e.preventDefault();
      const all = Array.from(e.dataTransfer.files);
      if (ref.current.onDrop(e.dataTransfer) === false) offer({ files: all });
    };
    document.addEventListener('dragenter', enter);
    document.addEventListener('dragleave', leave);
    document.addEventListener('dragover', move);
    document.addEventListener('drop', drop);
    return () => {
      document.removeEventListener('dragenter', enter);
      document.removeEventListener('dragleave', leave);
      document.removeEventListener('dragover', move);
      document.removeEventListener('drop', drop);
    };
  }, []);
}
