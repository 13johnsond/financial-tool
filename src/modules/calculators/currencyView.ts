import type { FeatureModule } from '../../lib/module';
import { fill, h, field, moneyInput, select } from '../../lib/dom';
import { CURRENCIES } from '../../lib/currencies';
import { convert, crossRate, fetchRates, isStale, manualRateTable, RATES_CACHE_KEY, type RateTable } from './engine';
import { live, note, readMoney } from './ui';

export const currencyView: FeatureModule = {
  id: 'currency',
  title: 'Currency converter',
  icon: '💱',
  placement: 'more',
  async render(root, ctx) {
    const settings = await ctx.db.settings();
    let table = await ctx.db.getSetting<RateTable | null>(RATES_CACHE_KEY, null);
    let status = '';
    let busy = false;

    const codes = () => [...new Set([...CURRENCIES, ...Object.keys(table?.rates ?? {})])].sort();
    const amount = moneyInput('amount', '100.00');
    const from = select('from', codes().map((c) => [c, c]), settings.baseCurrency);
    const to = select('to', codes().map((c) => [c, c]), settings.baseCurrency === 'EUR' ? 'USD' : 'EUR');
    const manual = h('input', { name: 'manual', inputmode: 'decimal', placeholder: 'optional', autocomplete: 'off' });
    const manualLabel = h('span', {});
    const out = h('div', {});
    const rateInfo = h('div', {});

    const download = async () => {
      if (busy) return;
      busy = true; status = 'Downloading rates…'; compute();
      try {
        table = await fetchRates(settings.baseCurrency);
        await ctx.db.setSetting(RATES_CACHE_KEY, table);
        status = '';
      } catch {
        status = 'Could not download rates. You can type a rate below.';
      }
      busy = false;
      compute();
    };

    const swap = h('button', { type: 'button', class: 'btn', 'aria-label': 'Swap currencies', onclick: () => { const f = from.value; from.value = to.value; to.value = f; compute(); } }, '⇅');
    const form = h('form', { class: 'form card', novalidate: true },
      field('Amount', amount),
      h('div', { class: 'row3', style: 'grid-template-columns:1fr auto 1fr; align-items:end' }, field('From', from), swap, field('To', to)),
      field('', manual, 'Type your own rate to override, e.g. the rate your bank gave you.'),
      out);
    form.querySelector('.field-label:empty')?.replaceWith(h('span', { class: 'field-label' }, manualLabel));

    function compute() {
      manualLabel.textContent = `My rate: 1 ${from.value} =  ? ${to.value}`;
      const amt = readMoney(amount, null);
      const m = Number(manual.value.replace(/,/g, '.'));
      const useManual = manual.value.trim() !== '' && Number.isFinite(m) && m > 0;
      const t = useManual ? manualRateTable(from.value, to.value, m) : table;
      const parts: (Node | null)[] = [];
      if (amt === null) parts.push(h('p', { class: 'muted' }, 'Enter an amount.'));
      else if (!t) parts.push(h('p', { class: 'muted' }, 'No rates yet. Download them or type a rate.'));
      else {
        try {
          const result = convert(amt, from.value, to.value, t);
          const rate = crossRate(from.value, to.value, t);
          parts.push(h('div', { class: 'stats' }, h('div', {},
            h('small', { class: 'muted' }, `${ctx.money(amt, from.value)} is`),
            h('strong', { class: 'big' }, ctx.money(result, to.value)),
            h('small', { class: 'muted' }, `1 ${from.value} = ${rate.toPrecision(6)} ${to.value}${useManual ? ' (your rate)' : ''}`))));
        } catch {
          parts.push(h('p', { class: 'muted' }, `No rate for ${from.value} to ${to.value}. Type a rate instead.`));
        }
      }
      fill(out, ...parts);

      const dl = h('button', { type: 'button', class: 'btn', disabled: busy, onclick: download }, table ? 'Refresh rates' : 'Download rates');
      fill(rateInfo, h('section', { class: 'card' },
        h('h2', {}, 'Exchange rates'),
        table ? h('p', { class: 'small' }, `Central bank reference rates published ${table.date}. Downloaded ${new Date(table.fetchedAt).toLocaleString()}.`) : null,
        status ? h('p', { class: 'small', role: 'status' }, status) : null,
        settings.allowRateDownloads
          ? h('div', { class: 'actions' }, dl)
          : h('div', {}, note('Rate downloads are off. Turn them on in Settings to get daily rates. Only the currency code is sent, never your amounts or data.'),
              h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => ctx.go('settings') }, 'Open Settings'))),
        h('small', { class: 'hint' }, 'Reference rates are a good guide. Banks and card networks usually add a fee or margin.')));
    }
    live(form, compute);
    compute();

    fill(root, h('header', { class: 'page-head' }, h('h1', {}, 'Currency converter')), form, rateInfo);
    if (settings.allowRateDownloads && (!table || isStale(table))) void download();
  },
};
