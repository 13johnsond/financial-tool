/**
 * Turn OCR output (words with pixel boxes) into the same TextLine[] the PDF reader produces,
 * so scans and photos go through the exact same statement parser and balance double-check.
 *
 * Pure and framework-free, so it runs in Node tests. No network, no DOM.
 */
import type { TextCell, TextLine } from '../extractText';

export interface OcrBox { x0: number; y0: number; x1: number; y1: number }
export interface OcrWord { text: string; confidence: number; bbox: OcrBox }
export interface OcrLine { words: OcrWord[]; bbox: OcrBox }

/** What we need from a tesseract.js page (blocks output). */
export interface OcrPage {
  blocks: { paragraphs: { lines: OcrLine[] }[] }[] | null;
}

/** A line read by OCR. Carries the lowest word confidence (0-100) so the review screen can flag it. */
export interface OcrTextLine extends TextLine {
  ocrConfidence: number;
}

/** PDF statements are measured in points on a ~612pt wide page. Scale OCR pixels to match, so the parser's distances still fit. */
const PAGE_WIDTH_PT = 612;

/**
 * Fix the usual OCR slips inside amounts only (O→0, l/I→1, S→5, B→8) and stray spaces in "1, 234.56".
 * Words that are not number-like are left alone, so merchant names are not changed.
 */
export function cleanOcrToken(s: string): string {
  let w = s.replace(/[‐‑‒–—−]/g, '-').replace(/[“”«»]/g, '"').replace(/[‘’]/g, "'");
  const core = w.replace(/^[-+($€]+|[)\-+€$]+$|\s*(CR|DR)$/gi, '');
  const digits = (core.match(/\d/g) ?? []).length;
  const lookalikes = (core.match(/[OoIlS|B]/g) ?? []).length;
  // Mostly digits with separators and at most a couple of look-alike letters: treat as a number.
  if (digits >= 2 && lookalikes <= 2 && /^[\dOoIlS|B.,' ]+$/.test(core) && /[.,]\s*[\dOoIlS|B]{2}$/.test(core)) {
    w = w.replace(core, core.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/\s+/g, ''));
  }
  return w;
}

/** OCR sometimes splits "1,234.56" into "1, 234.56". Put it back together. */
export function joinSplitNumbers(s: string): string {
  return s.replace(/(\d[.,]) (\d{3}(?:[.,]\d{3})*[.,]\d{2}\b)/g, '$1$2');
}

interface Row { lines: OcrLine[]; top: number; bottom: number }

/**
 * Words from one OCR'd page -> visual lines, top to bottom.
 * OCR often reads a table column (dates, amounts) as its own block; rows that overlap vertically
 * are merged back so a line reads "11/03 PAYROLL 2,150.00 3,050.00" like it does in a real PDF.
 */
export function ocrPageToLines(page: OcrPage, pageNo: number, pageWidthPx: number, pageHeightPx: number): OcrTextLine[] {
  const all: OcrLine[] = [];
  for (const b of page.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
    const words = l.words.filter((w) => w.text.trim() !== '');
    if (words.length) all.push({ ...l, words });
  }
  all.sort((a, b) => (a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1));

  const rows: Row[] = [];
  for (const l of all) {
    const h = Math.max(1, l.bbox.y1 - l.bbox.y0);
    // Join the row whose vertical span overlaps this line by at least half its height.
    const row = rows.find((r) => Math.min(r.bottom, l.bbox.y1) - Math.max(r.top, l.bbox.y0) >= 0.5 * Math.min(h, r.bottom - r.top));
    if (row) { row.lines.push(l); row.top = Math.min(row.top, l.bbox.y0); row.bottom = Math.max(row.bottom, l.bbox.y1); }
    else rows.push({ lines: [l], top: l.bbox.y0, bottom: l.bbox.y1 });
  }
  rows.sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom));

  const scale = PAGE_WIDTH_PT / Math.max(1, pageWidthPx);
  return rows.map((r) => {
    const words = r.lines.flatMap((l) => l.words).sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const heights = words.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
    const em = Math.max(1, heights[Math.floor(heights.length / 2)] ?? 10);
    const cells: TextCell[] = [];
    let text = '';
    let cell: { x: number; parts: string[] } | null = null;
    let prevEnd: number | null = null;
    for (const w of words) {
      const word = cleanOcrToken(w.text.trim());
      const gap = prevEnd === null ? 0 : w.bbox.x0 - prevEnd;
      // A gap wider than about one letter height is a column break, like a wide gap in a PDF.
      const wide = prevEnd !== null && gap > em * 1.2;
      if (prevEnd !== null) text += wide ? '  ' : ' ';
      text += word;
      if (!cell || wide) {
        if (cell) cells.push({ x: cell.x * scale, text: cell.parts.join(' ') });
        cell = { x: w.bbox.x0, parts: [word] };
      } else cell.parts.push(word);
      prevEnd = w.bbox.x1;
    }
    if (cell) cells.push({ x: cell.x * scale, text: cell.parts.join(' ') });
    for (const c of cells) c.text = joinSplitNumbers(c.text);
    text = joinSplitNumbers(text);
    return {
      page: pageNo,
      // PDF y grows upward; keep that so code comparing y values behaves the same.
      y: (pageHeightPx - (r.top + r.bottom) / 2) * scale,
      cells,
      text,
      ocrConfidence: Math.min(...words.map((w) => w.confidence)),
    };
  });
}

/** Below this, a word is likely misread (tesseract confidence 0-100). */
export const LOW_OCR_CONFIDENCE = 70;

/**
 * Flag transactions read from blurry or uncertain OCR lines, so the review screen highlights them
 * just like rows whose sign is a guess. Returns how many were flagged.
 */
export function flagUncertainRows(
  transactions: { page: number; rawLine: string; confidence: 'high' | 'medium' | 'low' }[],
  lines: OcrTextLine[],
): number {
  const conf = new Map(lines.map((l) => [`${l.page}|${l.text.trim()}`, l.ocrConfidence]));
  let n = 0;
  for (const t of transactions) {
    const c = conf.get(`${t.page}|${t.rawLine}`);
    if (c !== undefined && c < LOW_OCR_CONFIDENCE && t.confidence !== 'low') { t.confidence = 'low'; n++; }
  }
  return n;
}
