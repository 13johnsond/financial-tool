/**
 * Browser-only: load the locally bundled pdf.js on demand (keeps the first app load small)
 * and read a statement File. Uses the "legacy" build so older iPhones (iOS 16/17 Safari) work.
 * No CDN: Vite copies the worker into the app's own files, so CSP worker-src 'self' is enough.
 */
import { extractLines, PdfHasNoTextError, type PdfJsLike, type TextLine } from './extractText';
import type { OcrTextLine } from './ocr/ocrLines';

let pdfjsPromise: Promise<PdfJsLike> | null = null;

async function getPdfJs(): Promise<PdfJsLike> {
  pdfjsPromise ??= (async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    return pdfjs as unknown as PdfJsLike;
  })();
  return pdfjsPromise;
}

export class NeedsPasswordError extends Error {
  constructor(public wrong: boolean) { super(wrong ? 'Wrong password' : 'Password needed'); }
}

/** Progress while reading: which page, and how far OCR is on it (0-1). */
export type ReadProgress = (info: { page: number; pages: number; fraction: number; stage: 'text' | 'loading-ocr' | 'ocr' }) => void;

export interface ReadResult {
  lines: TextLine[];
  /** Lines that came from OCR (scanned pages or photos), with confidence. Empty for normal PDFs. */
  ocrLines: OcrTextLine[];
}

/** OCR code is loaded only when a scan or photo turns up, so normal imports stay light. */
const loadOcr = () => Promise.all([import('./ocr/ocrEngine'), import('./ocr/pictures')]);

export async function readStatementFile(file: File, password?: string, onProgress?: ReadProgress): Promise<ReadResult> {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const ocrLines: OcrTextLine[] = [];
  try {
    const lines = await extractLines(pdfjs, data, {
      password,
      readPageImage: async (page, pageNo, pages) => {
        const [{ ocrCanvas }, { pdfPageToCanvas, releaseCanvas }] = await loadOcr();
        onProgress?.({ page: pageNo, pages, fraction: 0, stage: 'ocr' });
        const canvas = await pdfPageToCanvas(page);
        try {
          const got = await ocrCanvas(canvas, pageNo, (fraction, stage) =>
            onProgress?.({ page: pageNo, pages, fraction, stage: stage === 'reading' ? 'ocr' : 'loading-ocr' }));
          ocrLines.push(...got);
          return got;
        } finally {
          releaseCanvas(canvas);
        }
      },
    });
    return { lines, ocrLines };
  } catch (e) {
    const err = e as { name?: string; code?: number };
    // pdf.js PasswordException: code 1 = needs password, 2 = incorrect password.
    if (err?.name === 'PasswordException') throw new NeedsPasswordError(err.code === 2);
    throw e;
  }
}

interface RenderablePdf {
  getDocument(src: { data: Uint8Array; password?: string; [opt: string]: unknown }): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{
        getViewport(o: { scale: number }): { width: number; height: number };
        render(o: { canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas?: HTMLCanvasElement }): { promise: Promise<void> };
      }>;
    }>;
    destroy(): Promise<void>;
  };
}

/** Draw every page of a stored PDF into `into`, as images, on the device. */
export async function renderPdf(data: ArrayBuffer, into: HTMLElement, width: number, password?: string): Promise<void> {
  const pdfjs = (await getPdfJs()) as unknown as RenderablePdf;
  const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), password, isEvalSupported: false, useWorkerFetch: false });
  try {
    const doc = await task.promise;
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: (width / base.width) * ratio });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = '100%';
      canvas.className = 'st-pdfpage';
      into.append(canvas);
      await page.render({ canvasContext: canvas.getContext('2d')!, viewport, canvas }).promise;
    }
  } catch (e) {
    const err = e as { name?: string; code?: number };
    if (err?.name === 'PasswordException') throw new NeedsPasswordError(err.code === 2);
    throw e;
  } finally {
    await task.destroy();
  }
}

/** Photos of one statement, in page order. Each picture is one page. */
export async function readStatementImages(files: File[], onProgress?: ReadProgress): Promise<ReadResult> {
  const [{ ocrCanvas }, { imageFileToCanvas, releaseCanvas }] = await loadOcr();
  const lines: OcrTextLine[] = [];
  for (let i = 0; i < files.length; i++) {
    const page = i + 1;
    onProgress?.({ page, pages: files.length, fraction: 0, stage: 'ocr' });
    const canvas = await imageFileToCanvas(files[i]!);
    try {
      lines.push(...(await ocrCanvas(canvas, page, (fraction, stage) =>
        onProgress?.({ page, pages: files.length, fraction, stage: stage === 'reading' ? 'ocr' : 'loading-ocr' }))));
    } finally {
      releaseCanvas(canvas);
    }
  }
  if (!lines.length) throw new PdfHasNoTextError();
  return { lines, ocrLines: lines };
}
