import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfInspectResult } from '../../types/nexus';
import { nexusRpc, stageWorkspaceFile } from '../../api/client';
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
  const info = await nexusRpc<PdfInspectResult>('pdf_inspect', { staged_path: up.staged_path, display_name: file.name });
  count += 1;
  return { id: `d${count}`, name: file.name, size: file.size, path: up.staged_path, info, art: new PageArt(file) };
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
