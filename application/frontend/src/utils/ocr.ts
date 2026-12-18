/** OCR in the page with Tesseract (tesseract.js), Italian and English, fully offline:
 *  the engine and the language data are in public/ocr. Nothing is sent anywhere. */
import type { Worker } from 'tesseract.js';

export interface OcrWord {
  /** The word as read. */
  t: string;
  /** x0, y0, x1, y1 in pixels of the picture, from the top left. */
  b: [number, number, number, number];
}

export interface OcrResult {
  text: string;
  words: OcrWord[];
  /** Mean confidence 0-100 as Tesseract reports it. */
  confidence: number;
}

export type OcrLang = 'auto' | 'ita' | 'eng';

const asset = (p: string): string => new URL(`ocr/${p}`, document.baseURI).href;

let made: { lang: OcrLang; worker: Promise<Worker> } | null = null;
let progress: ((share: number) => void) | null = null;

async function worker(lang: OcrLang): Promise<Worker> {
  if (made && made.lang === lang) return made.worker;
  if (made) void made.worker.then((w) => w.terminate()).catch(() => undefined);
  const langs = lang === 'auto' ? ['ita', 'eng'] : [lang];
  const next = import('tesseract.js').then(({ createWorker, OEM }) =>
    createWorker(langs, OEM.LSTM_ONLY, {
      workerPath: asset('worker.min.js'),
      corePath: asset('tesseract-core-simd-lstm.wasm.js'),
      langPath: asset('lang'),
      gzip: true,
      logger: (m: { status: string; progress: number }) => {
        if (m.status === 'recognizing text') progress?.(m.progress);
      },
    })
  );
  made = { lang, worker: next };
  next.catch(() => {
    if (made?.worker === next) made = null;
  });
  return next;
}

interface TBlock {
  paragraphs?: { lines?: { words?: { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }[] }[] }[];
}

/** Reads one picture (a canvas or an image file). `onShare` gets 0..1 while it reads. */
export async function readText(image: HTMLCanvasElement | Blob, lang: OcrLang, onShare?: (share: number) => void): Promise<OcrResult> {
  const w = await worker(lang);
  progress = onShare ?? null;
  try {
    const { data } = await w.recognize(image, {}, { text: true, blocks: true });
    const words: OcrWord[] = [];
    for (const block of (data.blocks ?? []) as TBlock[]) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          for (const word of line.words ?? []) {
            const t = word.text.trim();
            if (t) words.push({ t, b: [word.bbox.x0, word.bbox.y0, word.bbox.x1, word.bbox.y1] });
          }
        }
      }
    }
    return { text: (data.text ?? '').trim(), words, confidence: Math.round(data.confidence ?? 0) };
  } finally {
    progress = null;
  }
}

/** Stops the engine and frees its memory (about 60 MB while it is loaded). */
export async function closeOcr(): Promise<void> {
  const m = made;
  made = null;
  if (m) await m.worker.then((w) => w.terminate()).catch(() => undefined);
}
