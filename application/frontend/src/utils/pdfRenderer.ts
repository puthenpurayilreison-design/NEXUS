import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPageThumbnail {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  rotationDeg: number;
  thumbnailDataUrl: string;
}

export interface HighDpiRenderedPage {
  pageNumber: number;
  blob: Blob;
  /** What was really reached. A very large sheet does not fit at 600. */
  dpi: number;
  widthPx: number;
  heightPx: number;
  /** The page on paper, in points, the way it is seen (turned pages included). */
  pt: [number, number];
  mimeType: string;
  ext: 'png' | 'jpg' | 'webp';
}

export async function loadPdfDocument(source: File | ArrayBuffer | Uint8Array) {
  let bytes: Uint8Array;
  if (source instanceof File) {
    const ab = await source.arrayBuffer();
    bytes = new Uint8Array(ab);
  } else if (source instanceof ArrayBuffer) {
    bytes = new Uint8Array(source);
  } else {
    bytes = source;
  }

  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
  });
  return await loadingTask.promise;
}

export async function renderPdfPageThumbnail(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  maxDimPx = 300,
  extraRotationDeg = 0
): Promise<RenderedPageThumbnail> {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const totalRotation = (((baseViewport.rotation || 0) + extraRotationDeg) % 360 + 360) % 360;
  const unscaled = page.getViewport({ scale: 1, rotation: totalRotation });
  const longestSide = Math.max(unscaled.width, unscaled.height, 1);
  const scale = Math.min(Math.max(maxDimPx / longestSide, 0.25), 2.5);
  const viewport = page.getViewport({ scale, rotation: totalRotation });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('2D Canvas context unavailable');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvas,
    canvasContext: ctx,
    viewport,
    background: 'rgb(255,255,255)',
  }).promise;

  const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.86);
  canvas.width = 0;
  canvas.height = 0;
  page.cleanup();

  return {
    pageNumber,
    widthPt: Math.round(baseViewport.width * 10) / 10,
    heightPt: Math.round(baseViewport.height * 10) / 10,
    rotationDeg: baseViewport.rotation || 0,
    thumbnailDataUrl,
  };
}

export async function renderPdfPageHighDpi(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  dpi: number,
  format: 'png' | 'jpg' | 'webp',
  quality = 0.92
): Promise<HighDpiRenderedPage> {
  const page = await doc.getPage(pageNumber);
  const clampedDpi = Math.min(Math.max(dpi, 72), 600);
  const rawScale = clampedDpi / 72;

  const baseVp = page.getViewport({ scale: 1 });
  // A4 at 600 dots is 4960 × 7016. The old limit of 5400 pixels made 461 of it
  // and still said 600. Only very large sheets meet these limits.
  const maxAllowedScale = Math.min(
    rawScale,
    9000 / Math.max(baseVp.width, baseVp.height, 1),
    Math.sqrt(64e6 / Math.max(baseVp.width * baseVp.height, 1))
  );
  const viewport = page.getViewport({ scale: maxAllowedScale });

  const canvas = document.createElement('canvas');
  const widthPx = Math.max(1, Math.round(viewport.width));
  const heightPx = Math.max(1, Math.round(viewport.height));
  canvas.width = widthPx;
  canvas.height = heightPx;

  const ctx = canvas.getContext('2d', { alpha: format !== 'jpg' });
  if (!ctx) {
    throw new Error('2D Canvas context unavailable');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthPx, heightPx);

  await page.render({
    canvas,
    canvasContext: ctx,
    viewport,
    background: 'rgb(255,255,255)',
  }).promise;

  const mimeType =
    format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
  const clampedQuality = Math.min(Math.max(quality, 0.1), 1.0);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error(`Failed to encode page ${pageNumber} as ${format.toUpperCase()}`));
      },
      mimeType,
      format === 'png' ? undefined : clampedQuality
    );
  });

  canvas.width = 0;
  canvas.height = 0;
  page.cleanup();

  return {
    pageNumber,
    blob,
    dpi: Math.round(maxAllowedScale * 72),
    widthPx,
    heightPx,
    pt: [baseVp.width, baseVp.height],
    mimeType,
    ext: format,
  };
}

export function parsePageRangeSpec(spec: string, totalPages: number): {
  pages: number[];
  groups: { label: string; pages: number[] }[];
  error: string | null;
} {
  const trimmed = spec.trim();
  if (!trimmed) {
    const all = Array.from({ length: totalPages }, (_, i) => i + 1);
    return {
      pages: all,
      groups: totalPages > 0 ? [{ label: `1-${totalPages}`, pages: all }] : [],
      error: null,
    };
  }

  const no = (error: string) => ({ pages: [], groups: [], error });
  const number = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t) : NaN);
  const allPages: number[] = [];
  const groups: { label: string; pages: number[] }[] = [];
  // The same rules as the engine: "1–3" and "1; 3" are common, "5-" goes to
  // the end and "-3" starts at the first page.
  for (const token of trimmed.replace(/[–—−]/g, '-').split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean)) {
    const cut = token.indexOf('-');
    const left = cut < 0 ? token : token.slice(0, cut);
    const right = cut < 0 ? token : token.slice(cut + 1);
    if (cut >= 0 && !left.trim() && !right.trim()) return no('Write for example 1-3, 5');
    const a = cut >= 0 && !left.trim() ? 1 : number(left);
    const b = cut >= 0 && !right.trim() ? totalPages : number(right);
    if (Number.isNaN(a) || Number.isNaN(b)) return no(`“${token}” is not a page. Write for example 1-3, 5`);
    const wrong = [a, b].find((p) => p < 1 || p > totalPages);
    if (wrong !== undefined) return no(`There is no page ${wrong}: the document has ${totalPages}`);
    const pages = Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => (a <= b ? a + i : a - i));
    allPages.push(...pages);
    groups.push({ label: cut < 0 ? `${a}` : `${a}-${b}`, pages });
  }
  return { pages: allPages, groups, error: groups.length ? null : 'Write for example 1-3, 5' };
}
