/**
 * Vite plugin: serve the on-device scan reader (Tesseract) from the app itself, under ocr/.
 * Nothing is fetched from a CDN at runtime. Files come from node_modules:
 *   ocr/worker.min.js            tesseract.js worker
 *   ocr/core/*.wasm.js           engine (WebAssembly embedded), LSTM-only builds; the worker picks one for the device
 *   ocr/lang/{eng,spa}.traineddata.gz   English + Spanish, "best_int" models (fast, accurate for printed text)
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Plugin } from 'vite';

const require = createRequire(import.meta.url);
const pkgDir = (name: string) => path.dirname(require.resolve(`${name}/package.json`));

export function ocrFiles(): Record<string, string> {
  const core = pkgDir('tesseract.js-core');
  const files: Record<string, string> = {
    'ocr/worker.min.js': path.join(pkgDir('tesseract.js'), 'dist', 'worker.min.js'),
  };
  for (const v of ['', 'simd-', 'relaxedsimd-']) files[`ocr/core/tesseract-core-${v}lstm.wasm.js`] = path.join(core, `tesseract-core-${v}lstm.wasm.js`);
  for (const lang of ['eng', 'spa']) {
    files[`ocr/lang/${lang}.traineddata.gz`] = path.join(pkgDir(`@tesseract.js-data/${lang}`), '4.0.0_best_int', `${lang}.traineddata.gz`);
  }
  return files;
}

export function ocrAssets(): Plugin {
  const files = ocrFiles();
  return {
    name: 'ocr-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        const key = Object.keys(files).find((k) => url.endsWith(`/${k}`));
        if (!key) return next();
        res.setHeader('Content-Type', key.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        res.end(readFileSync(files[key]!));
      });
    },
    generateBundle() {
      for (const [fileName, src] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source: readFileSync(src) });
    },
  };
}
