import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfInspectResult } from '../../types/nexus';
import { getFileUrl, nexusRpc, NexusRpcError, stageWorkspaceFile } from '../../api/client';
import { loadPdfDocument, renderPdfPageThumbnail } from '../../utils/pdfRenderer';

/** The pages of one file as small pictures, drawn one after the other on demand. */
export class PageArt {
  private readonly doc: Promise<PDFDocumentProxy>;
  private readonly made = new Map<string, Promise<string>>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(file: File) {
    this.doc = loadPdfDocument(file);
    this.doc.catch(() => undefined);
  }

  page(n: number, side = 300): Promise<string> {
    const key = `${n}/${side}`;
    const had = this.made.get(key);
    if (had) return had;
    const next = this.chain.then(async () => (await renderPdfPageThumbnail(await this.doc, n, side)).thumbnailDataUrl);
    this.chain = next.catch(() => undefined);
    this.made.set(key, next);
    return next;
  }

  async whole(): Promise<PDFDocumentProxy> {
    return this.doc;
  }

  close(): void {
    this.doc.then((d) => d.loadingTask.destroy()).catch(() => undefined);
  }
}

export interface PdfDoc {
  id: string;
  name: string;
  size: number;
  path: string;
  info: PdfInspectResult;
  art: PageArt;
}

let count = 0;

/** Hands the file to the engine and reads what is in it. Throws the reason. */
export async function openPdf(file: File, onShare?: (share: number) => void): Promise<PdfDoc> {
  const up = await stageWorkspaceFile(file, onShare);
  const read = (path: string) => nexusRpc<PdfInspectResult>('pdf_inspect', { staged_path: path, display_name: file.name });
  let path = up.staged_path, art = file, info: PdfInspectResult;
  try { info = await read(path); } catch (e) {
    if (!(e instanceof NexusRpcError) || e.code !== 'AUTH_ERROR') throw e;
    const { askPassword } = await import('./AskPassword');
    for (let wrong = false; ; wrong = true) {
      const password = await askPassword(file.name, wrong);
      if (password === null) throw new Error(`${file.name} is locked with a password.`);
      try { path = (await nexusRpc<{ staged_path: string }>('pdf_open_locked', { source_path: up.staged_path, password })).staged_path; break; }
      catch (x) { if (!(x instanceof NexusRpcError) || x.code !== 'AUTH_ERROR') throw x; }
    }
    art = new File([await (await fetch(getFileUrl(path, true))).arrayBuffer()], file.name, { type: 'application/pdf' });
    info = await read(path);
  }
  count += 1;
  return { id: `d${count}`, name: file.name, size: file.size, path, info, art: new PageArt(art) };
}

/** Width to height as it is seen, after the turn stored in the page. */
export function ratioOf(doc: PdfDoc, n: number): number {
  const p = doc.info.pages[n - 1];
  if (!p || !p.width_pt || !p.height_pt) return 0.707;
  return p.rotation_deg % 180 ? p.height_pt / p.width_pt : p.width_pt / p.height_pt;
}

export const isPdf = (f: File): boolean => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';

export const pagesSaid = (n: number): string => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** "Report.pdf" becomes "Report". */
export const stemOf = (name: string): string => name.replace(/\.[^.]{1,5}$/, '');
