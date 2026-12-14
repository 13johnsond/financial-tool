# Financial Tool

A private personal finance app that installs on iPhone, Android, Mac and Windows from a web link.
All data stays in the browser's on-device storage (IndexedDB). No server, no accounts, no analytics.

## Privacy guarantees (and how they are enforced)
- **Content-Security-Policy** in `index.html` blocks every network request except the app's own files and
  `https://api.frankfurter.dev` (public exchange rates, only fetched if the user turns it on in Settings).
- No third-party scripts, fonts or CDNs. Everything is bundled.
- Scanned PDFs and phone photos are read with Tesseract (OCR) running on the device. Its engine and the
  English + Spanish language files are served from the app's own `ocr/` folder (copied from node_modules by
  `scripts/ocrAssets.ts`), downloaded only the first time someone reads a scan, then kept for offline use.
- User text is only ever inserted with `textContent` (see `src/lib/dom.ts`), never `innerHTML`.
- Backups are files the user saves themselves, optionally encrypted with a passphrase (AES-256-GCM, PBKDF2 600k).
- The host that serves the app files sees who downloads the app (like any website) but never any financial data.

## Develop
    npm install
    npm run dev        # http://localhost:5173
    npm test           # unit tests (money math, storage, backups)
    npm run build      # production build in dist/

## Publish (so friends and family can install it)
`dist/` is a static site. Upload it to any HTTPS static host (GitHub Pages, Netlify, Cloudflare Pages).
The build uses relative paths, so it works from a sub-folder like `https://name.github.io/finances/`.
HTTPS is required for installing and offline use.

## Install
- **iPhone/iPad:** open the link in Safari → Share → Add to Home Screen. (Installing also stops iOS from
  clearing the data after weeks without use.)
- **Android:** Chrome menu → Install app.
- **Mac/Windows:** Chrome or Edge → install icon in the address bar. Safari on Mac: File → Add to Dock.

## Structure
- `src/lib/types.ts` – shared data model. **Money is integer cents everywhere.**
- `src/lib/db.ts` – IndexedDB wrapper, backup export/import, schema upgrades.
- `src/lib/module.ts` – `FeatureModule` interface for adding screens; register them in `src/modules/index.ts`.
- `src/views/` – Home, Accounts, Income, More, Settings.
