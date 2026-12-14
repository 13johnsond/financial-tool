/**
 * Scanned statements and photos: OCR output -> statement lines -> the same parser and balance check.
 * The last tests run the real Tesseract engine in Node on sample scans/photos, fully offline,
 * using the same language files the app ships (no network).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import { extractLines, PdfHasNoTextError, type TextLine } from '../src/modules/import-budget/extractText.ts';
import { cleanOcrToken, flagUncertainRows, joinSplitNumbers, ocrPageToLines, type OcrLine, type OcrPage } from '../src/modules/import-budget/ocr/ocrLines.ts';
import { parseStatement } from '../src/modules/import-budget/parseStatement.ts';
import { ocrFiles } from '../scripts/ocrAssets.ts';

const FIX = path.join(import.meta.dirname, 'fixtures');

const word = (text: string, x0: number, y0: number, x1: number, y1: number, confidence = 95) => ({ text, confidence, bbox: { x0, y0, x1, y1 } });
const line = (...words: ReturnType<typeof word>[]): OcrLine => ({
  words,
  bbox: { x0: Math.min(...words.map((w) => w.bbox.x0)), y0: Math.min(...words.map((w) => w.bbox.y0)), x1: Math.max(...words.map((w) => w.bbox.x1)), y1: Math.max(...words.map((w) => w.bbox.y1)) },
});
const page = (...lines: OcrLine[][]): OcrPage => ({ blocks: lines.map((ls) => ({ paragraphs: [{ lines: ls }] })) });

describe('OCR clean-up', () => {
  it('fixes look-alike letters inside amounts only', () => {
    assert.equal(cleanOcrToken('1,2O4.56'), '1,204.56');
    assert.equal(cleanOcrToken('l23.45'), '123.45');
    assert.equal(cleanOcrToken('-6S,00'), '-65,00');
    assert.equal(cleanOcrToken('$1,0OO.00'), '$1,000.00');
    assert.equal(cleanOcrToken('BOSS'), 'BOSS'); // a word, not a number
    assert.equal(cleanOcrToken('SOL'), 'SOL');
    assert.equal(cleanOcrToken('11/03'), '11/03'); // dates untouched
    assert.equal(cleanOcrToken('–25,00'), '-25,00'); // en dash -> minus
  });
  it('rejoins numbers split after a thousands separator', () => {
    assert.equal(joinSplitNumbers('PAYROLL 2, 150.00 3,050.00'), 'PAYROLL 2,150.00 3,050.00');
    assert.equal(joinSplitNumbers('Nómina 2. 100,00'), 'Nómina 2.100,00');
    assert.equal(joinSplitNumbers('Item 3, 4 boxes'), 'Item 3, 4 boxes');
  });
});

describe('ocrPageToLines', () => {
  it('merges table columns read as separate blocks back into one row, with column gaps', () => {
    // Dates+descriptions in one block, amounts in another (common OCR layout), on a 2400px wide scan.
    const p = page(
      [line(word('11/03', 100, 500, 200, 530), word('ACME', 230, 500, 330, 530), word('PAYROLL', 345, 500, 500, 530)),
        line(word('11/05', 100, 560, 200, 590), word('PG&E', 230, 560, 320, 590))],
      [line(word('2,150.00', 1500, 503, 1660, 533)), line(word('88.4O', 1500, 562, 1610, 592, 40))],
    );
    const out = ocrPageToLines(p, 1, 2400, 3100);
    assert.equal(out.length, 2);
    assert.equal(out[0]!.text, '11/03 ACME PAYROLL  2,150.00');
    assert.equal(out[1]!.text, '11/05 PG&E  88.40');
    assert.deepEqual(out[0]!.cells.map((c) => c.text), ['11/03 ACME PAYROLL', '2,150.00']);
    // Scaled to PDF points (612 wide) so the parser's column distances behave the same.
    assert.ok(Math.abs(out[0]!.cells[1]!.x - 1500 * 612 / 2400) < 0.01);
    assert.ok(out[0]!.y > out[1]!.y, 'y grows upward like a PDF');
    assert.equal(out[1]!.ocrConfidence, 40);
  });

  it('keeps a slightly tilted row together', () => {
    const p = page([line(word('01/11/2026', 100, 400, 300, 430), word('Recibo', 330, 404, 450, 434), word('-950,00', 1600, 418, 1750, 448))]);
    assert.equal(ocrPageToLines(p, 1, 2400, 3100).length, 1);
  });

  it('flags rows from low-confidence lines for review', () => {
    const ls = ocrPageToLines(page(
      [line(word('Beginning', 100, 100, 300, 130), word('Balance', 320, 100, 460, 130), word('100.00', 1500, 100, 1620, 130))],
      [line(word('11/05', 100, 200, 200, 230), word('Store', 230, 200, 330, 230), word('-1O.00', 1500, 200, 1620, 230, 35))],
      [line(word('11/06', 100, 260, 200, 290), word('Cafe', 230, 260, 330, 290), word('-5.00', 1500, 260, 1620, 290))],
      [line(word('Ending', 100, 360, 240, 390), word('Balance', 260, 360, 400, 390), word('85.00', 1500, 360, 1620, 390))],
    ), 1, 2400, 3100);
    const parsed = parseStatement(ls, { region: 'us' });
    assert.equal(parsed.transactions.length, 2);
    assert.equal(flagUncertainRows(parsed.transactions, ls), 1);
    assert.equal(parsed.transactions.find((t) => t.description.includes('Store'))!.confidence, 'low');
    assert.equal(parsed.transactions.find((t) => t.description.includes('Cafe'))!.confidence, 'high');
  });
});

describe('image-only PDFs', () => {
  const scanned = () => new Uint8Array(readFileSync(path.join(FIX, 'scans', 'scanned_checking.pdf')));

  it('without a scan reader, still says the PDF has no text', async () => {
    await assert.rejects(extractLines(pdfjs as any, scanned()), PdfHasNoTextError);
  });

  it('hands pages with no text to the scan reader', async () => {
    const calls: number[] = [];
    const fake: TextLine[] = [{ page: 1, y: 700, cells: [], text: 'Beginning Balance 1.00' }];
    const out = await extractLines(pdfjs as any, scanned(), { readPageImage: async (_p, n) => { calls.push(n); return fake; } });
    assert.deepEqual(calls, [1]);
    assert.deepEqual(out, fake);
  });

  it('never sends normal text PDFs to the scan reader', async () => {
    let called = false;
    const data = new Uint8Array(readFileSync(path.join(FIX, 'statements', 'checking.pdf')));
    const out = await extractLines(pdfjs as any, data, { readPageImage: async () => { called = true; return []; } });
    assert.equal(called, false);
    assert.ok(out.length > 5);
  });
});

/** Width and height of a JPEG (from its SOF marker), so tests can scale like the app does. */
function jpegSize(buf: Buffer): { width: number; height: number } {
  let i = 2;
  while (i < buf.length) {
    const marker = buf[i + 1]!;
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  throw new Error('not a JPEG');
}

describe('real on-device OCR of scans and phone photos', { timeout: 120_000 }, () => {
  let worker: Worker;
  let langDir: string;
  before(async () => {
    // Same English + Spanish files the app serves from ocr/lang/.
    langDir = mkdtempSync(path.join(os.tmpdir(), 'ocr-lang-'));
    for (const [name, src] of Object.entries(ocrFiles())) if (name.startsWith('ocr/lang/')) copyFileSync(src, path.join(langDir, path.basename(name)));
    worker = await createWorker(['eng', 'spa'], OEM.LSTM_ONLY, { langPath: langDir, cacheMethod: 'none', gzip: true });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1', user_defined_dpi: '300' });
  });
  after(async () => {
    await worker?.terminate();
    rmSync(langDir, { recursive: true, force: true });
  });

  const read = async (file: string) => {
    const buf = readFileSync(path.join(FIX, 'scans', file));
    const { width, height } = jpegSize(buf);
    const { data } = await worker.recognize(buf, { rotateAuto: true }, { blocks: true, text: false });
    return ocrPageToLines(data as unknown as OcrPage, 1, width, height);
  };

  it('US checking statement scan: every amount and the balances match', async () => {
    const parsed = parseStatement(await read('checking_scan.jpg'));
    assert.equal(parsed.transactions.length, 9);
    assert.equal(parsed.reconciliation?.opening, 250000);
    assert.equal(parsed.reconciliation?.closing, 311866);
    assert.ok(parsed.reconciliation, "balances found");
    assert.equal(parsed.reconciliation.parsedNet, parsed.reconciliation.expectedNet);
    assert.deepEqual(parsed.transactions.find((t) => /PAYROLL/.test(t.description))?.amount, 215000);
  });

  it('Spanish bank statement photo (tilted, grainy): reads accents and 1.234,56 amounts', async () => {
    const parsed = parseStatement(await read('es_cuenta_photo.jpg'));
    assert.equal(parsed.currency, 'EUR');
    assert.equal(parsed.transactions.length, 7);
    assert.ok(parsed.reconciliation, "balances found");
    assert.equal(parsed.reconciliation.parsedNet, parsed.reconciliation.expectedNet);
    assert.ok(parsed.transactions.some((t) => t.description.includes('Nómina') && t.amount === 210000));
  });

  it('Mexican card statement photo (tilted, yellowed paper)', async () => {
    const parsed = parseStatement(await read('mx_tarjeta_photo.jpg'));
    assert.ok(parsed.transactions.length >= 4, `found ${parsed.transactions.length}`);
    assert.ok(parsed.reconciliation, "balances found");
    assert.equal(parsed.reconciliation.parsedNet, parsed.reconciliation.expectedNet);
  });
});
