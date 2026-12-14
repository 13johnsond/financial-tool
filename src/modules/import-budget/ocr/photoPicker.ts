/**
 * "Photos of a paper statement" picker: take one photo per page with the camera (or pick them
 * from the photo library), see the pages in order, then read them all as one statement.
 * The pictures stay in memory on this device only.
 */
import { h } from '../../../lib/dom';
import { t, tn } from '../../../lib/i18n';

export function photoPicker(onRead: (files: File[]) => void | Promise<void>): HTMLElement {
  let pages: { file: File; url: string }[] = [];

  // Opens the camera straight away on phones; on computers it is a normal file picker.
  const camera = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, 'aria-label': t('Take a photo') });
  const library = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, 'aria-label': t('Choose photos') });
  const takeBtn = h('button', { type: 'button' }, `📷 ${t('Take a photo')}`);
  const pickBtn = h('button', { type: 'button' }, `🖼️ ${t('Choose photos')}`);
  takeBtn.addEventListener('click', () => camera.click());
  pickBtn.addEventListener('click', () => library.click());

  const tray = h('div', { class: 'st-pages' });
  const readBtn = h('button', { type: 'button', class: 'st-primary' });
  const clearBtn = h('button', { type: 'button' }, t('Clear'));
  const actions = h('div', { class: 'st-row' }, clearBtn, readBtn);

  const render = () => {
    tray.replaceChildren(...pages.map((p, i) => {
      const remove = h('button', { type: 'button', class: 'st-page-x', 'aria-label': t('Remove page {n}', { n: i + 1 }) }, '×');
      remove.addEventListener('click', () => { URL.revokeObjectURL(p.url); pages.splice(i, 1); render(); });
      return h('figure', { class: 'st-page' }, h('img', { src: p.url, alt: t('Page {n}', { n: i + 1 }) }), h('figcaption', {}, String(i + 1)), remove);
    }));
    readBtn.textContent = tn(pages.length, 'Read {n} page', 'Read {n} pages');
    takeBtn.textContent = `📷 ${pages.length ? t('Add another page') : t('Take a photo')}`;
    actions.hidden = pages.length === 0;
    tray.hidden = pages.length === 0;
  };
  const add = (input: HTMLInputElement) => {
    for (const file of input.files ?? []) pages.push({ file, url: URL.createObjectURL(file) });
    input.value = ''; // so the same photo can be picked again after removing it
    render();
  };
  camera.addEventListener('change', () => add(camera));
  library.addEventListener('change', () => add(library));
  const clear = () => { for (const p of pages) URL.revokeObjectURL(p.url); pages = []; render(); };
  clearBtn.addEventListener('click', clear);
  readBtn.addEventListener('click', async () => {
    const files = pages.map((p) => p.file);
    clear();
    await onRead(files);
  });
  render();

  return h('div', { class: 'st-photos' },
    h('h3', {}, t('Photos or scans of a paper statement')),
    h('p', { class: 'st-muted' }, t('One photo per page, in order. Lay the page flat in good light and fill the screen with it.')),
    h('div', { class: 'st-row st-wrap-row' }, takeBtn, pickBtn),
    camera, library, tray, actions);
}

export function isImageFile(f: File): boolean {
  return f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?)$/i.test(f.name);
}
