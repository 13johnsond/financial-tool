/**
 * Settings > Appearance: theme, accent color, text size and compact view (kept on this device),
 * and the way in to category icons, colors and names.
 */
import type { AppContext } from '../lib/module';
import { field, h, select } from '../lib/dom';
import { t } from '../lib/i18n';
import {
  ACCENTS, accentPref, compactPref, isLightNow, setAccentPref, setCompactPref, setTextSizePref, setThemePref, textSizePref, themePref,
  type AccentPref, type TextSizePref, type ThemePref,
} from '../lib/theme';

function accentNames(): Record<AccentPref, string> {
  return { cyan: t('Cyan'), violet: t('Violet'), blue: t('Blue'), green: t('Green'), pink: t('Pink'), orange: t('Orange') };
}

/** A row of buttons where one is chosen (aria-pressed), like an iPhone segmented control. */
function segmented<V extends string>(label: string, options: [V, string][], value: V, onPick: (v: V) => void): HTMLElement {
  // Each button shows an "A" at the size it picks, named for screen readers, so four fit on any phone and in any language.
  const buttons = options.map(([v, text]) => {
    const b = h('button', { type: 'button', class: `ts-${v}`, 'aria-pressed': String(v === value), 'aria-label': text, title: text }, 'A');
    b.addEventListener('click', () => {
      buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      onPick(v);
    });
    return b;
  });
  return h('div', { class: 'seg', role: 'group', 'aria-label': label }, buttons);
}

export function appearanceCard(ctx: AppContext): HTMLElement {
  const swatches = h('div', { class: 'swatches', role: 'group', 'aria-label': t('Accent color') });
  const drawSwatches = () => {
    const now = accentPref(), names = accentNames(), light = isLightNow();
    swatches.replaceChildren(...(Object.keys(ACCENTS) as AccentPref[]).map((a) => {
      const b = h('button', { type: 'button', class: 'swatch', 'aria-pressed': String(a === now), 'aria-label': names[a], title: names[a] }, a === now ? '✓' : '');
      b.style.setProperty('--sw', ACCENTS[a][light ? 'light' : 'dark'].accent);
      b.addEventListener('click', () => { setAccentPref(a); drawSwatches(); });
      return b;
    }));
  };
  drawSwatches();

  const themeSel = select('theme', [['dark', t('Dark (futuristic)')], ['light', t('Light')], ['auto', t('Match phone')]], themePref());
  // The swatches show the light or dark version of each color, so redraw them with the theme.
  themeSel.addEventListener('change', () => { setThemePref(themeSel.value as ThemePref); drawSwatches(); });

  const size = segmented<TextSizePref>(t('Text size'),
    [['small', t('Small')], ['default', t('Default')], ['large', t('Large')], ['xlarge', t('Larger')]], textSizePref(), setTextSizePref);

  const compact = h('input', { type: 'checkbox', checked: compactPref() });
  compact.addEventListener('change', () => setCompactPref(compact.checked));

  return h('section', { class: 'card' }, h('h2', {}, t('Appearance')),
    field(t('Theme'), themeSel),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('Accent color')), swatches),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('Text size')), size),
    h('label', { class: 'switch' }, compact, h('span', {}, t('Compact view')), h('small', { class: 'hint' }, t('Less space around cards and rows, so more fits on the screen.'))),
    h('p', { class: 'small muted' }, t('Theme, accent, text size and compact view are saved on this device only.')),
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => ctx.go('categories') }, t('Category icons, colors & names'))));
}
