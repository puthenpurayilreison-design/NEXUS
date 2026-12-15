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
  previewDataUrl: string;
  widthPx: number;
  heightPx: number;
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
    isEvalSupported: false,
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

export async function renderAllPdfThumbnails(
  file: File,
  maxDimPx = 280,
  onProgress?: (completed: number, total: number) => void
): Promise<{ pageCount: number; pages: RenderedPageThumbnail[] }> {
  const doc = await loadPdfDocument(file);
  try {
    const total = doc.numPages;
    const pages: RenderedPageThumbnail[] = [];
    for (let p = 1; p <= total; p++) {
      const thumb = await renderPdfPageThumbnail(doc, p, maxDimPx);
      pages.push(thumb);
      onProgress?.(p, total);
    }
    return { pageCount: total, pages };
  } finally {
    await doc.destroy();
  }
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
  // Cap single-side canvas dimension at 5400px to guard GPU memory on huge architectural sheets
  const maxAllowedScale = Math.min(rawScale, 5400 / Math.max(baseVp.width, baseVp.height, 1));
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

  // Generate lightweight preview thumbnail dataURL for the UI gallery
  const previewCanvas = document.createElement('canvas');
  const previewScale = Math.min(1, 340 / Math.max(widthPx, heightPx));
  previewCanvas.width = Math.max(1, Math.round(widthPx * previewScale));
  previewCanvas.height = Math.max(1, Math.round(heightPx * previewScale));
  const pCtx = previewCanvas.getContext('2d');
  if (pCtx) {
    pCtx.drawImage(canvas, 0, 0, previewCanvas.width, previewCanvas.height);
  }
  const previewDataUrl = previewCanvas.toDataURL('image/jpeg', 0.82);

  canvas.width = 0;
  canvas.height = 0;
  previewCanvas.width = 0;
  previewCanvas.height = 0;
  page.cleanup();

  return {
    pageNumber,
    blob,
    previewDataUrl,
    widthPx,
    heightPx,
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

  const tokens = trimmed
    .split(/[,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const allPages: number[] = [];
  const groups: { label: string; pages: number[] }[] = [];

  for (const token of tokens) {
    if (token.includes('-')) {
      const [rawStart, rawEnd, ...extra] = token.split('-').map((s) => s.trim());
      if (extra.length > 0 || !rawStart) {
        return { pages: [], groups: [], error: `Invalid range "${token}". Example: 1-3, 5` };
      }
      const start = Number(rawStart);
      const end = !rawEnd || rawEnd.toLowerCase() === 'end' ? totalPages : Number(rawEnd);
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 1 ||
        end < 1 ||
        start > totalPages ||
        end > totalPages
      ) {
        return {
          pages: [],
          groups: [],
          error: `Range "${token}" exceeds document bounds (1–${totalPages})`,
        };
      }
      const groupPages: number[] = [];
      if (start <= end) {
        for (let p = start; p <= end; p++) groupPages.push(p);
      } else {
        for (let p = start; p >= end; p--) groupPages.push(p);
      }
      allPages.push(...groupPages);
      groups.push({ label: `${start}-${end}`, pages: groupPages });
    } else {
      const p = Number(token);
      if (!Number.isInteger(p) || p < 1 || p > totalPages) {
        return {
          pages: [],
          groups: [],
          error: `Page "${token}" is outside bounds (1–${totalPages})`,
        };
      }
      allPages.push(p);
      groups.push({ label: `p${p}`, pages: [p] });
    }
  }

  return { pages: allPages, groups, error: null };
}
