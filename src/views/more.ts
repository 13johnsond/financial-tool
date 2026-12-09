import type { FeatureModule } from '../lib/module';
import { fill, h } from '../lib/dom';

export function moreView(items: () => FeatureModule[]): FeatureModule {
  return {
    id: 'more',
    title: 'More',
    icon: '☰',
    placement: 'tab',
    render(root, ctx) {
      fill(root, 
        h('header', { class: 'page-head' }, h('h1', {}, 'More')),
        h('section', { class: 'card' }, h('ul', { class: 'list' }, items().map((m) =>
          h('li', {}, h('button', { class: 'row', onclick: () => ctx.go(m.id) },
            h('span', { class: 'row-main' }, h('strong', {}, `${m.icon}  ${m.title}`)), h('span', { class: 'chev' }, '›')))))),
      );
    },
  };
}
