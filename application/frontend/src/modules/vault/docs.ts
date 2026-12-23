/** Private Vault › DOCUMENTS: what a document is, when it expires, and its pictures, which live only in memory. */
import { useEffect, useState } from 'react';
import { nexusRpc } from '../../api/client';
import { LANG } from '../../utils/lang';

export interface Facts {
  name: string;
  category: string;
  holder: string;
  first_name: string;
  last_name: string;
  born: string | null;
  number: string;
  issuer: string;
  issued: string | null;
  expires: string | null;
  note: string;
  fields: [string, string][];
  favorite: boolean;
}
export type Side = '' | 'front' | 'back';
export interface Page {
  id: string;
  side: Side;
  mime: string;
  bytes: number;
  width: number;
  height: number;
}
export interface Doc {
  id: string;
  facts: Facts;
  pages: Page[];
  count_id: string | null;
  created_at: string;
  updated_at: string;
}

export const KINDS = ['Identity card', 'Passport', 'Driving licence', 'Health card', 'Certificates', 'Travel documents', 'Insurance', 'Other documents'];
export const emptyFacts = (category = 'Identity card', holder = ''): Facts => ({ name: '', category, holder, first_name: '', last_name: '', born: null, number: '', issuer: '', issued: null, expires: null, note: '', fields: [], favorite: false });

/** Days from today to a day, on the calendar. */
export function daysTo(day: string, now = new Date()): number {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}
export const SOON = 90;
export type Expiry = { state: 'none' | 'fine' | 'soon' | 'over'; text: string };
export function expiryOf(f: Pick<Facts, 'expires'>): Expiry {
  if (!f.expires) return { state: 'none', text: '' };
  const n = daysTo(f.expires);
  const text = n < 0 ? (n === -1 ? 'Expired yesterday' : `Expired ${-n} days ago`) : n === 0 ? 'Expires today' : n === 1 ? 'Expires tomorrow' : n <= SOON ? `Expires in ${n} days` : `Valid until ${dayOf(f.expires, true)}`;
  return { state: n < 0 ? 'over' : n <= SOON ? 'soon' : 'fine', text };
}
export function dayOf(day: string, short = false): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(LANG, { day: 'numeric', month: short ? 'short' : 'long', year: 'numeric' });
}
/** Says that a document expires, without saying which one or whose. */
export const countName = (category: string): string => (KINDS.slice(0, 7).includes(category) && category !== 'Certificates' && category !== 'Travel documents' ? `${category} expires` : 'A document expires');

/* ---- pictures ---- */

const open = new Map<string, Promise<string>>();
let round = 0;

/** A picture of a page as an address that works only in this window, until the vault is locked. */
export function pictureOf(doc: string, page: string, small: boolean): Promise<string> {
  const key = `${page}:${small}`;
  let p = open.get(key);
  if (!p) {
    const mine = round;
    p = nexusRpc<{ mime: string; data_b64: string }>('vault_document_page', { id: doc, page, small }).then((r) => {
      // Locked while it was on its way: it must not appear any more.
      if (mine !== round) throw new Error('The vault is locked.');
      const text = atob(r.data_b64);
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: r.mime }));
    });
    p.catch(() => open.delete(key));
    open.set(key, p);
  }
  return p;
}
/** Every picture leaves the memory of the window. */
export function forgetPictures(): void {
  round += 1;
  for (const p of open.values()) p.then(URL.revokeObjectURL, () => undefined);
  open.clear();
}
export function usePicture(doc: string, page: string | undefined, small: boolean, wanted = true): { url: string | null; wrong: string | null } {
  const [got, setGot] = useState<{ key: string; url: string | null; wrong: string | null }>({ key: '', url: null, wrong: null });
  const key = `${page}:${small}`;
  useEffect(() => {
    if (!page || !wanted) return undefined;
    let gone = false;
    pictureOf(doc, page, small).then(
      (url) => !gone && setGot({ key, url, wrong: null }),
      (e: unknown) => !gone && setGot({ key, url: null, wrong: e instanceof Error ? e.message : 'This page cannot be shown.' })
    );
    return () => {
      gone = true;
    };
  }, [doc, page, small, wanted, key]);
  return got.key === key ? got : { url: null, wrong: null };
}

/* ---- pictures coming in ---- */

export const TAKES = 'image/*,application/pdf';
export interface Incoming {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  side: Side;
}
let count = 0;
const incoming = (name: string, blob: Blob): Incoming => ({ id: `new-${(count += 1)}`, name, blob, url: URL.createObjectURL(blob), side: '' });

/** Pictures as they are, a PDF as one picture for each page. Nothing is written anywhere. */
export async function takeFiles(files: File[], room: number): Promise<{ list: Incoming[]; wrong: string[] }> {
  const list: Incoming[] = [], wrong: string[] = [];
  for (const f of files) {
    if (list.length >= room) {
      wrong.push('A document can have 40 pages.');
      break;
    }
    if (f.size > 30 * 1024 * 1024) wrong.push(`${f.name} is larger than 30 MB.`);
    else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
      try {
        const { loadPdfDocument, renderPdfPageHighDpi } = await import('../../utils/pdfRenderer');
        const pdf = await loadPdfDocument(f);
        try {
          for (let n = 1; n <= pdf.numPages && list.length < room; n += 1) list.push(incoming(`${f.name}, page ${n}`, (await renderPdfPageHighDpi(pdf, n, 200, 'jpg', 0.92)).blob));
          if (pdf.numPages > room) wrong.push('A document can have 40 pages: the rest was left out.');
        } finally {
          void pdf.loadingTask.destroy();
        }
      } catch {
        wrong.push(`${f.name} cannot be read. Is it locked with a password?`);
      }
    } else if (f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(f.name)) list.push(incoming(f.name, f));
    else wrong.push(`${f.name} is not a picture or a PDF.`);
  }
  return { list, wrong };
}
const base64 = (b: Blob): Promise<string> =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] ?? '');
    r.onerror = () => no(new Error('This picture could not be read.'));
    r.readAsDataURL(b);
  });
export const sendPage = async (doc: string, p: Incoming, insteadOf?: string): Promise<Doc> =>
  nexusRpc<Doc>('vault_document_add_page', { id: doc, data_b64: await base64(p.blob), side: p.side, instead_of: insteadOf ?? null });
