import type { FeatureModule } from '../lib/module';
import { fill, h } from '../lib/dom';
import { t } from '../lib/i18n';

export function moreView(items: () => FeatureModule[]): FeatureModule {
  return {
    id: 'more',
    get title() { return t('More'); },
    icon: '☰',
    placement: 'tab',
    render(root, ctx) {
      fill(root, 
        h('header', { class: 'page-head' }, h('h1', {}, t('More'))),
        h('section', { class: 'card' }, h('ul', { class: 'list' }, items().map((m) =>
          h('li', {}, h('button', { class: 'row', onclick: () => ctx.go(m.id) },
            h('span', { class: 'row-main' }, h('strong', {}, `${m.icon}  ${m.title}`)), h('span', { class: 'chev' }, '›')))))),
      );
    },
  };
}
