/**
 * Pull text out of a PDF entirely on the device using pdf.js.
 * Nothing is uploaded: the bytes are read in the browser (or Node for tests).
 *
 * The app must bundle pdf.js and its worker locally (no CDN) so the app works offline
 * and no third party sees that a statement was opened. See README for the Vite setup.
 */

export interface TextCell {
  x: number;
  text: string;
}

export interface TextLine {
  page: number;
  y: number;
  cells: TextCell[];
  /** Cells joined; a wide horizontal gap becomes two spaces so columns stay apart. */
  text: string;
}

interface RawItem {
  str: string;
  transform: number[];
  width: number;
}

/** Minimal slice of the pdf.js API we use, so callers can inject either build. */
export interface PdfJsLike {
  getDocument(src: { data: Uint8Array; password?: string; [opt: string]: unknown }): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<PdfPageLike>;
    }>;
    destroy(): Promise<void>;
  };
}

export interface PdfPageLike {
  getTextContent(): Promise<{ items: unknown[] }>;
}

/**
 * Reads a page that has (almost) no text, i.e. a scanned image, with OCR. Browser code passes one
 * that renders the page and runs on-device OCR; without it, image-only PDFs raise PdfHasNoTextError.
 */
export type ReadPageImage = (page: PdfPageLike, pageNo: number, numPages: number) => Promise<TextLine[]>;

/** A page with fewer text lines than this is treated as a scan (bank PDFs have dozens per page). */
export const MIN_TEXT_LINES_PER_PAGE = 3;

export class PdfHasNoTextError extends Error {
  constructor() {
    super(
      'This PDF has no readable text. It is probably a scan or photo. ' +
        'Download the statement from your bank website as a PDF instead of scanning it.',
    );
  }
}

export async function extractLines(
  pdfjs: PdfJsLike,
  data: Uint8Array,
  opts: { password?: string; readPageImage?: ReadPageImage; onScannedPage?: () => void } = {},
): Promise<TextLine[]> {
  // pdf.js takes ownership of the buffer, so hand it a copy.
  const task = pdfjs.getDocument({
    data: data.slice(),
    password: opts.password,
    // Keep pdf.js from evaluating code or fetching anything: we only need the text.
    isEvalSupported: false,
    disableFontFace: true,
    useWorkerFetch: false,
    useSystemFonts: false,
    stopAtErrors: false,
  });
  const doc = await task.promise;
  const lines: TextLine[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = (content.items as RawItem[]).filter((i) => typeof i.str === 'string' && i.str.trim() !== '');
      const pageLines = groupIntoLines(items, p);
      if (pageLines.length < MIN_TEXT_LINES_PER_PAGE && opts.readPageImage) {
        opts.onScannedPage?.();
        lines.push(...(await opts.readPageImage(page, p, doc.numPages)));
      } else lines.push(...pageLines);
    }
  } finally {
    await task.destroy();
  }
  if (lines.length === 0) throw new PdfHasNoTextError();
  return lines;
}

/** Exported for tests. Groups positioned text items into visual lines, top to bottom. */
export function groupIntoLines(items: RawItem[], page: number, yTolerance = 2.5): TextLine[] {
  const rows: { y: number; items: RawItem[] }[] = [];
  // PDF y grows upward, so sort descending to read top to bottom.
  const sorted = [...items].sort((a, b) => (b.transform[5] ?? 0) - (a.transform[5] ?? 0));
  for (const it of sorted) {
    const y = it.transform[5] ?? 0;
    const row = rows.find((r) => Math.abs(r.y - y) <= yTolerance);
    if (row) row.items.push(it);
    else rows.push({ y, items: [it] });
  }
  return rows.map((r) => {
    const its = r.items.sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0));
    const cells: TextCell[] = [];
    let text = '';
    let prevEnd: number | null = null;
    for (const it of its) {
      const x = it.transform[4] ?? 0;
      const fontSize = Math.abs(it.transform[0] ?? 10) || 10;
      if (prevEnd !== null) {
        const gap = x - prevEnd;
        text += gap > fontSize * 1.2 ? '  ' : gap > fontSize * 0.15 ? ' ' : '';
      }
      text += it.str;
      cells.push({ x, text: it.str.trim() });
      prevEnd = x + (it.width ?? 0);
    }
    return { page, y: r.y, cells, text: text.replace(/\s+$/, '') };
  });
}
