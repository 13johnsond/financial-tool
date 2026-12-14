/**
 * Browser-only: turn a statement photo or a scanned PDF page into a canvas for OCR.
 * Pictures never leave the device: they are drawn into an in-memory canvas and dropped afterwards.
 */

/** OCR reads best around 300 dpi: a US Letter / A4 page about 2,500 px wide. */
const TARGET_WIDTH = 2500;
/** iPhones refuse canvases above ~16.7 million pixels; stay well under to avoid running out of memory. */
const MAX_PIXELS = 12_000_000;

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Scale factor so the picture is about TARGET_WIDTH wide (never enlarging photos past 2x) and under MAX_PIXELS. */
export function fitScale(width: number, height: number, maxUpscale = 2): number {
  let s = Math.min(maxUpscale, TARGET_WIDTH / width);
  if (width * height * s * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / (width * height));
  return s;
}

/** Load a photo (JPEG/PNG/HEIC where Safari supports it). Safari applies the photo's rotation (EXIF) itself. */
export async function imageFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight;
    const s = fitScale(w, h);
    const c = makeCanvas(w * s, h * s);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface RenderablePage {
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: { canvas: HTMLCanvasElement; viewport: unknown; background?: string }): { promise: Promise<void> };
}

/** Draw a scanned PDF page at OCR resolution. */
export async function pdfPageToCanvas(page: unknown): Promise<HTMLCanvasElement> {
  const p = page as RenderablePage;
  const base = p.getViewport({ scale: 1 });
  const viewport = p.getViewport({ scale: fitScale(base.width, base.height, 6) });
  const c = makeCanvas(viewport.width, viewport.height);
  await p.render({ canvas: c, viewport, background: '#ffffff' }).promise;
  return c;
}

/** Let the browser reuse the memory now (iOS keeps canvas memory until the size is zeroed). */
export function releaseCanvas(c: HTMLCanvasElement): void {
  c.width = 0;
  c.height = 0;
}
