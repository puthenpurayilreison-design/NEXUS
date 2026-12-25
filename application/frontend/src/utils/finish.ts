/**
 * Something has really ended: a download, a conversion, a clean-up, a countdown. One place says it for every
 * tool, and components/Moment.tsx draws it. Nothing is announced before the engine has answered.
 */
import type { SupportedPlatformLogoId } from './platformDetect';

export type FinishKind = 'video' | 'download' | 'convert' | 'compress' | 'pdf' | 'lock' | 'open' | 'send' | 'clean' | 'image' | 'keep' | 'many';
export interface Finish {
  kind: FinishKind;
  title: string;
  text?: string;
  /** "PNG" and "JPG" on the two sides of the card that turns. */
  from?: string;
  to?: string;
  /** How much smaller, from 0 to 1: the block is pressed that far. */
  share?: number;
  /** Where the video comes from: its own logo and colours, and a screen of its own shape. */
  site?: SupportedPlatformLogoId;
  sound?: boolean;
}
export interface BigFinish { title: string; text: string; open?: () => void }

const KEY = 'nexus.moments';
const read = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
};
let on = read();
const all = new Set<() => void>(), small = new Set<(f: Finish) => void>(), big = new Set<(f: BigFinish) => void>();
export const finishesOn = (): boolean => on;
export const watchFinishes = (f: () => void): (() => void) => (all.add(f), () => void all.delete(f));
export function setFinishes(next: boolean): void {
  on = next;
  try {
    localStorage.setItem(KEY, next ? 'on' : 'off');
  } catch {
    // It counts until the window closes.
  }
  all.forEach((f) => f());
}
export const finish = (f: Finish): void => void (on && small.forEach((s) => s(f)));
export const finishBig = (f: BigFinish): void => void (on && big.forEach((s) => s(f)));
export function onFinish(s: (f: Finish) => void, b: (f: BigFinish) => void): () => void {
  small.add(s);
  big.add(b);
  return () => {
    small.delete(s);
    big.delete(b);
  };
}

const size = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const nameOf = (p: unknown): string => (typeof p === 'string' ? p.split(/[\\/]/).pop() ?? '' : '');
type R = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** What the answer of a command means. A command that is not here ends nothing that deserves it. */
const ENDS: Record<string, (r: R, a: R) => Finish | null> = {
  pdf_images_merge: (r) => ({ kind: 'pdf', title: 'PDF ready', text: nameOf(r.output_path) }),
  pdf_merge_split: (r) => ({ kind: 'pdf', title: 'PDF ready', text: nameOf(r.output_path) }),
  pdf_watermark_clean: (r) => ({ kind: 'pdf', title: 'PDF ready', text: nameOf(r.output_path) }),
  pdf_write: (r, a) => ({ kind: 'pdf', title: a.word === 'signed' ? 'Signed' : a.word === 'numbered' ? 'Numbered' : 'PDF ready', text: nameOf(r.output_path) }),
  pdf_lock: (r, a) => ({ kind: 'lock', title: a.open ? 'Locked' : 'Limits set', text: nameOf(r.output_path) }),
  pdf_unlock: (r) => ({ kind: 'open', title: 'Open again', text: nameOf(r.output_path) }),
  pdf_ocr_layer: (r) => ({ kind: 'pdf', title: 'You can search it now', text: nameOf(r.output_path) }),
  pdf_compress_direct: (r) => {
    const before = num(r.input_bytes) || num(r.original_bytes), after = num(r.output_bytes) || num(r.compressed_bytes);
    return before > after && after ? { kind: 'compress', title: `${Math.round((1 - after / before) * 100)}% smaller`, text: nameOf(r.output_path), share: 1 - after / before } : { kind: 'pdf', title: 'PDF ready', text: nameOf(r.output_path) };
  },
  security_lock: (r) => ({ kind: 'lock', title: 'Locked', text: nameOf(r.output_path ?? r.name) }),
  security_unlock: (r) => ({ kind: 'open', title: 'Open again', text: nameOf(r.output_path ?? r.name) }),
  vault_document_save: (_r, a) => (a.id ? null : { kind: 'keep', title: 'In your vault', text: 'Only you can open it' }),
  cleaner_execute_trash: (r) => {
    const bytes = num(r.deleted_bytes) || num(r.reclaimed_bytes);
    return bytes > 0 ? { kind: 'clean', title: `${size(bytes)} ${num(r.deleted_bytes) ? 'freed' : 'in the Recycle Bin'}` } : null;
  },
  cleaner_empty_bin: (r) => (num(r.freed_bytes) > 0 ? { kind: 'clean', title: `${size(num(r.freed_bytes))} freed`, text: 'The Recycle Bin is empty' } : null),
};
export function endOf(cmd: string, answer: unknown, args: Record<string, unknown>): void {
  if (!on || !(cmd in ENDS)) return;
  const f = ENDS[cmd]((answer ?? {}) as R, args);
  if (f) finish(f);
}
export const sizeText = size;

const SHOWS: Finish[] = [
  { kind: 'video', title: 'Ready to play', text: 'Made up, to look at', site: 'tiktok' }, { kind: 'compress', title: '62% smaller', text: 'Made up, to look at', share: 0.62 }, { kind: 'convert', title: 'It is a JPG now', text: 'Made up, to look at', from: 'PNG', to: 'JPG' }, { kind: 'download', title: 'Download finished', text: 'Made up, to look at' },
  { kind: 'pdf', title: 'PDF ready', text: 'Made up, to look at' }, { kind: 'lock', title: 'Locked', text: 'Made up, to look at' }, { kind: 'clean', title: '1.4 GB freed', text: 'Made up, to look at' }, { kind: 'send', title: 'Your link is ready', text: 'Made up, to look at' }, { kind: 'image', title: 'Background removed', text: 'Made up, to look at' }, { kind: 'keep', title: 'In your vault', text: 'Made up, to look at' }, { kind: 'open', title: 'Open again', text: 'Made up, to look at' },
];
let nth = 0;
/** The next one of all, for Settings. */
export const tryFinish = (): void => finish(SHOWS[nth++ % SHOWS.length]);
