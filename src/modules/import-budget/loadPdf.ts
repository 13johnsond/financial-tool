/**
 * Browser-only: load the locally bundled pdf.js on demand (keeps the first app load small)
 * and read a statement File. Uses the "legacy" build so older iPhones (iOS 16/17 Safari) work.
 * No CDN: Vite copies the worker into the app's own files, so CSP worker-src 'self' is enough.
 */
import { extractLines, type PdfJsLike, type TextLine } from './extractText';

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

export async function readStatementFile(file: File, password?: string): Promise<TextLine[]> {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  try {
    return await extractLines(pdfjs, data, { password });
  } catch (e) {
    const err = e as { name?: string; code?: number };
    // pdf.js PasswordException: code 1 = needs password, 2 = incorrect password.
    if (err?.name === 'PasswordException') throw new NeedsPasswordError(err.code === 2);
    throw e;
  }
}
