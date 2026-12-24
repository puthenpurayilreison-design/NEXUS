/** The words of a file for Study: documents by the engine, photos and scanned pages read here, on this computer. */
import { nexusRpc, stageWorkspaceFile } from '../../api/client';
import { openable } from '../../utils/upright';
import type { FromFile } from './api';

export interface Source { id: number; name: string; state: 'reading' | 'ready' | 'bad'; share: number | null; text: string; words: number; cards: FromFile['cards']; said: string | null }
const MOST_PAGES = 60;
const count = (t: string) => t.split(/\s+/).filter(Boolean).length;

/** `tell` hears how far it is: a share of 0 to 1, or a word. */
export async function takeFile(file: File, tell: (share: number | null, said?: string) => void, off: AbortSignal): Promise<Pick<Source, 'text' | 'words' | 'cards' | 'said'>> {
  const staged = await stageWorkspaceFile(file, (s) => tell(s * 0.4), off);
  tell(null);
  const r = await nexusRpc<FromFile>('study_read', { path: staged.staged_path, name: file.name });
  if (r.cards.length) return { text: '', words: 0, cards: r.cards, said: null };
  if (!r.picture && !r.scan) {
    if (!r.words) throw new Error(r.note ?? 'There are no words in this file.');
    return { text: r.text, words: r.words, cards: [], said: r.note };
  }
  const { readText } = await import('../../utils/ocr');
  if (r.picture) {
    const { text } = await readText(await openable(file), 'auto', (s) => tell(s));
    if (count(text) < 3) throw new Error('No words were found in this photo. Closer, straight and with light it works better.');
    return { text: text.trim(), words: count(text), cards: [], said: 'Read from a photo: look it over, some letters may be wrong.' };
  }
  const [{ openPdf }, { renderPdfPageHighDpi }] = await Promise.all([import('../pdf/doc'), import('../../utils/pdfRenderer')]);
  const doc = await openPdf(file);
  try {
    const pdf = await doc.art.whole(), n = Math.min(MOST_PAGES, doc.info.page_count), out: string[] = [];
    for (let i = 1; i <= n; i += 1) {
      if (off.aborted) throw new DOMException('Stopped', 'AbortError');
      const pic = await renderPdfPageHighDpi(pdf, i, 220, 'png');
      out.push((await readText(pic.blob, 'auto', (s) => tell((i - 1 + s) / n, `page ${i} of ${n}`))).text.trim());
    }
    const text = out.filter(Boolean).join('\n\n');
    if (count(text) < 3) throw new Error('No words were found on these pages.');
    return { text, words: count(text), cards: [], said: doc.info.page_count > n ? `Only the first ${n} pages were read.` : 'Read from scanned pages: some letters may be wrong.' };
  } finally { doc.art.close(); }
}
