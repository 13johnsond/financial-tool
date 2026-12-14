/**
 * Browser-only: read text from pictures (scanned PDF pages, phone photos) on the device with Tesseract.
 *
 * Everything is served from the app's own files under ocr/ (see the copy step in vite.config.ts):
 * the worker script, the WebAssembly engine and the English + Spanish language data. No CDN is ever
 * contacted, and the CSP (connect-src 'self') would block it anyway. The language data is kept in
 * this browser's own storage after the first scan, so later scans work offline.
 */
import type { Worker as TessWorker } from 'tesseract.js';
import { ocrPageToLines, type OcrPage, type OcrTextLine } from './ocrLines';

export type OcrProgress = (fraction: number, stage: 'loading' | 'reading') => void;

let workerPromise: Promise<TessWorker> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let progressCb: OcrProgress | undefined;

/** Absolute URL of the app's bundled OCR files (relative paths would resolve inside the worker). */
function ocrBase(): string {
  return new URL('ocr/', document.baseURI).href;
}

async function getWorker(): Promise<TessWorker> {
  clearTimeout(idleTimer);
  workerPromise ??= (async () => {
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    const base = ocrBase();
    const worker = await createWorker(['eng', 'spa'], OEM.LSTM_ONLY, {
      workerPath: `${base}worker.min.js`,
      corePath: `${base}core/`,
      langPath: `${base}lang`,
      gzip: true,
      workerBlobURL: false, // load the worker as a normal same-origin file (CSP friendly)
      logger: (m) => {
        if (!progressCb) return;
        if (m.status === 'recognizing text') progressCb(m.progress, 'reading');
        else progressCb(m.progress, 'loading');
      },
    });
    // Treat each page as a page of text (auto layout) and keep the gaps between columns.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1', user_defined_dpi: '300' });
    return worker;
  })();
  try {
    return await workerPromise;
  } catch (e) {
    workerPromise = null;
    throw e;
  }
}

/** Free the engine's memory (it is large on phones) a little while after the last page. */
function releaseSoon(): void {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    const w = workerPromise;
    workerPromise = null;
    if (w) (await w.catch(() => null))?.terminate();
  }, 60_000);
}

/** OCR one page image. `pageNo` is 1-based. */
export async function ocrCanvas(canvas: HTMLCanvasElement, pageNo: number, onProgress?: OcrProgress): Promise<OcrTextLine[]> {
  const worker = await getWorker();
  progressCb = onProgress;
  try {
    // rotateAuto straightens slightly tilted photos before reading.
    const { data } = await worker.recognize(canvas, { rotateAuto: true }, { blocks: true, text: false });
    return ocrPageToLines(data as unknown as OcrPage, pageNo, canvas.width, canvas.height);
  } finally {
    progressCb = undefined;
    releaseSoon();
  }
}
