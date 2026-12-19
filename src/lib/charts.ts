/**
 * Small, dependency-free charts drawn with SVG and plain HTML on the device.
 * No chart library or chart service: nothing is downloaded and no data leaves the app.
 *
 * Text (names, values) is always set with textContent, so user data cannot inject markup.
 * Colors come from CSS classes (.series-1 ... .series-6, .series-other) defined in charts.css,
 * so light and dark themes each use their own validated palette.
 * Every chart has a text alternative next to it in the app (a legend with values or a table).
 */
import './charts.css';
import { h } from './dom';
import { donutArcs, nearestIndex, niceTicks, OTHER_KEY, percentLabel, type Part } from './chartMath';

export { compactMoney, OTHER_KEY, topParts, type Part } from './chartMath';

const SVG = 'http://www.w3.org/2000/svg';

function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

// ---------- Line chart (forecast, payoff) ----------

export interface LineSeries {
  name: string;
  values: number[];
  /** Palette slot 1-6. Assigned by meaning, never by rank, so a color always means the same thing. */
  slot: number;
}

export interface LineChartOptions {
  series: LineSeries[];
  /** One label per point, e.g. month names. */
  labels: string[];
  /** Full value for the tooltip, e.g. "$1,234.56". */
  format: (v: number) => string;
  /** Short value for the y axis, e.g. "$1.2K". */
  formatAxis: (v: number) => string;
  /** Vertical markers, e.g. the month the cards are paid off. */
  markers?: { index: number; label: string }[];
  /** What the chart shows, for screen readers. */
  label: string;
  height?: number;
}

/**
 * Line chart with a crosshair readout: tap or drag across it (or use arrow keys) to see every series
 * for that month. Draws when it gets its width, and redraws when the width changes.
 */
export function lineChart(o: LineChartOptions): HTMLElement {
  const height = o.height ?? 200;
  const n = o.labels.length;
  const svg = s('svg', { class: 'chart-svg', height, role: 'img', 'aria-label': o.label, tabindex: 0 });
  const tip = h('div', { class: 'chart-tip', 'aria-live': 'polite' });
  tip.hidden = true;
  const legend = o.series.length > 1
    ? h('div', { class: 'chart-legend' }, o.series.map((se) => h('span', {}, h('i', { class: `key-line series-${se.slot}` }), se.name)))
    : null;
  const plotWrap = h('div', { class: 'chart-plot' });
  plotWrap.append(svg, tip);
  const wrap = h('figure', { class: 'chart' }, legend, plotWrap);

  const all = o.series.flatMap((se) => se.values).filter(Number.isFinite);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all), 4);
  const yMin = ticks[0]!, yMax = ticks[ticks.length - 1]!;

  let drawnWidth = 0;
  let active = -1;
  let geom = { left: 0, top: 0, w: 0, hgt: 0 };
  const cross = s('g', { class: 'chart-cross' });

  const draw = (width: number) => {
    if (width < 120 || width === drawnWidth) return;
    const first = drawnWidth === 0;
    drawnWidth = width;
    svg.setAttribute('width', String(width));
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.replaceChildren();
    const top = o.markers?.length ? 22 : 8;
    const bottom = 22;
    // Leave room for the widest axis label.
    const left = Math.min(72, 10 + Math.max(...ticks.map((tk) => o.formatAxis(tk).length)) * 6.6);
    const right = 10;
    const w = width - left - right, hgt = height - top - bottom;
    geom = { left, top, w, hgt };
    const x = (i: number) => left + (n <= 1 ? w / 2 : (i / (n - 1)) * w);
    const y = (v: number) => top + hgt - ((v - yMin) / (yMax - yMin || 1)) * hgt;

    const grid = s('g', { class: 'chart-grid' });
    for (const tk of ticks) {
      const gy = y(tk);
      grid.append(s('line', { x1: left, x2: left + w, y1: gy, y2: gy, class: tk === 0 ? 'zero' : '' }));
      const lab = s('text', { x: left - 6, y: gy + 4, 'text-anchor': 'end' });
      lab.textContent = o.formatAxis(tk);
      grid.append(lab);
    }
    // A few month labels along the bottom: first, middle(s), last.
    const xCount = Math.max(2, Math.min(n, Math.floor(w / 90)));
    const shown = new Set<number>();
    for (let k = 0; k < xCount; k++) shown.add(Math.round((k / (xCount - 1)) * (n - 1)));
    for (const i of shown) {
      const lab = s('text', { x: x(i), y: height - 6, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' });
      lab.textContent = o.labels[i] ?? '';
      grid.append(lab);
    }
    svg.append(grid);

    for (const m of o.markers ?? []) {
      if (m.index < 0 || m.index >= n) continue;
      const mx = x(m.index);
      const g = s('g', { class: 'chart-marker' });
      g.append(s('line', { x1: mx, x2: mx, y1: top - 4, y2: top + hgt }));
      const anchor = mx > left + w * 0.66 ? 'end' : mx < left + w * 0.33 ? 'start' : 'middle';
      const lab = s('text', { x: mx, y: 12, 'text-anchor': anchor });
      lab.textContent = m.label;
      g.append(lab);
      svg.append(g);
    }

    for (const se of o.series) {
      const d = se.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
      const area = `${d}L${x(se.values.length - 1).toFixed(1)},${y(Math.max(yMin, 0)).toFixed(1)}L${x(0).toFixed(1)},${y(Math.max(yMin, 0)).toFixed(1)}Z`;
      if (o.series.length === 1) svg.append(s('path', { d: area, class: `chart-area series-${se.slot}` }));
      // pathLength=1 lets CSS animate the line drawing itself in.
      svg.append(s('path', { d, class: `chart-line series-${se.slot}${first ? ' animate' : ''}`, pathLength: 1 }));
    }
    svg.append(cross);
    // Bigger hit area than the lines: the whole plot.
    svg.append(s('rect', { x: left, y: 0, width: w, height, class: 'chart-hit' }));
    if (active >= 0) show(active);
  };

  const show = (i: number) => {
    active = i;
    const { left, top, w, hgt } = geom;
    const px = left + (n <= 1 ? w / 2 : (i / (n - 1)) * w);
    const y = (v: number) => top + hgt - ((v - yMin) / (yMax - yMin || 1)) * hgt;
    cross.replaceChildren(s('line', { x1: px, x2: px, y1: top, y2: top + hgt }));
    for (const se of o.series) {
      const v = se.values[i];
      if (v === undefined) continue;
      cross.append(s('circle', { cx: px, cy: y(v), r: 4.5, class: `chart-dot series-${se.slot}` }));
    }
    tip.replaceChildren(h('div', { class: 'chart-tip-head' }, o.labels[i] ?? ''),
      ...o.series.map((se) => h('div', { class: 'chart-tip-row' }, h('i', { class: `key-line series-${se.slot}` }),
        h('strong', {}, o.format(se.values[i] ?? 0)), h('span', {}, se.name))));
    tip.hidden = false;
    // Keep the readout inside the chart, on the side away from the finger.
    const tw = tip.offsetWidth || 160;
    const leftPos = px > drawnWidth / 2 ? Math.max(0, px - tw - 12) : Math.min(drawnWidth - tw, px + 12);
    tip.style.left = `${leftPos}px`;
  };
  const hide = () => { active = -1; cross.replaceChildren(); tip.hidden = true; };
  const fromPointer = (e: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    // Screen pixels to chart units: they differ when the text size setting zooms the page.
    const k = r.width > 0 ? drawnWidth / r.width : 1;
    show(nearestIndex((e.clientX - r.left) * k - geom.left, geom.w, n));
  };
  svg.addEventListener('pointerdown', fromPointer);
  svg.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) fromPointer(e); });
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      show(Math.max(0, Math.min(n - 1, (active < 0 ? 0 : active) + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') hide();
  });

  observeWidth(plotWrap, draw);
  return wrap;
}

/** Calls draw(width) once the element is on screen and again whenever its width changes. */
function observeWidth(el: HTMLElement, draw: (w: number) => void): void {
  if (typeof ResizeObserver === 'undefined') { requestAnimationFrame(() => draw(el.clientWidth || 320)); return; }
  const ro = new ResizeObserver((entries) => {
    if (!el.isConnected && drawnOnce) { ro.disconnect(); return; }
    const w = Math.floor(entries[0]!.contentRect.width);
    if (w > 0) { drawnOnce = true; draw(w); }
  });
  let drawnOnce = false;
  ro.observe(el);
}

// ---------- Segmented bar (spending by category) ----------

/** Uses the part's own color (picked by the user for its category) in place of the position color. */
function tint<E extends HTMLElement | SVGElement>(el: E, p: Part): E {
  if (p.color && /^#[0-9a-f]{6}$/i.test(p.color)) el.style.setProperty('--c', p.color);
  return el;
}

/**
 * One whole split into parts: a single bar cut into segments, with a legend that lists every part's
 * amount and share. Colors go by position in the (already sorted) list, which is the order the legend shows.
 */
export function segmentedBar(parts: Part[], format: (v: number) => string, label: string): HTMLElement {
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  const bar = h('div', { class: 'seg-bar', role: 'img', 'aria-label': label });
  const legend = h('ul', { class: 'seg-legend' });
  parts.forEach((p, i) => {
    const cls = p.key === OTHER_KEY ? 'series-other' : `series-${i + 1}`;
    const pct = total > 0 ? (p.value / total) * 100 : 0;
    const seg = h('i', { class: cls });
    seg.style.flexGrow = String(p.value);
    seg.style.setProperty('--d', `${i * 60}ms`);
    bar.append(tint(seg, p));
    legend.append(h('li', {}, tint(h('i', { class: `key-box ${cls}` }), p), h('span', { class: 'seg-name' }, p.label),
      h('span', { class: 'seg-pct' }, `${pct < 1 && pct > 0 ? '<1' : Math.round(pct)}%`), h('strong', { class: 'seg-amt' }, format(p.value))));
  });
  return h('figure', { class: 'chart' }, bar, legend);
}

// ---------- Budget vs actual ----------

export interface BudgetRow { label: string; budget: number; spent: number }

/**
 * One row per category, all on the same scale: a bar for what was spent and a tick for the budget.
 * Spending past the budget is drawn in the "over" color with a warning sign, never color alone.
 */
export function budgetBars(rows: BudgetRow[], format: (v: number) => string, labels: { spent: string; budget: string; over: string }): HTMLElement {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.budget, r.spent)));
  const list = h('ul', { class: 'bva' });
  rows.forEach((r, i) => {
    const over = r.budget > 0 && r.spent > r.budget;
    const fill = h('i', { class: `bva-fill${over ? ' over' : ''}` });
    fill.style.width = `${(Math.min(r.spent, max) / max) * 100}%`;
    fill.style.setProperty('--d', `${i * 40}ms`);
    const track = h('div', { class: 'bva-track' }, fill);
    if (r.budget > 0) {
      const tick = h('b', { class: 'bva-budget' });
      tick.style.left = `${(r.budget / max) * 100}%`;
      track.append(tick);
    }
    list.append(h('li', {},
      h('div', { class: 'bva-head' }, h('span', { class: 'bva-name' }, over ? `⚠︎ ${r.label}` : r.label),
        h('span', { class: `bva-val${over ? ' neg' : ''}` }, r.budget > 0 ? `${format(r.spent)} / ${format(r.budget)}` : format(r.spent))),
      track));
  });
  return h('figure', { class: 'chart' },
    h('div', { class: 'chart-legend' }, h('span', {}, h('i', { class: 'key-box bva-key' }), labels.spent),
      h('span', {}, h('i', { class: 'key-tick' }), labels.budget), h('span', {}, h('i', { class: 'key-box bva-key over' }), labels.over)),
    list);
}

// ---------- Month columns (spending trend) ----------

export interface MonthColumn { label: string; fixed: number; variable: number; income: number }

/**
 * Spending per month as stacked columns (fixed + variable), with a line marking each month's income.
 * Tap a column to read its numbers underneath.
 */
export function monthColumns(cols: MonthColumn[], format: (v: number) => string, labels: { fixed: string; variable: string; income: string; spent: string }, selected = cols.length - 1): HTMLElement {
  const max = Math.max(1, ...cols.map((c) => Math.max(c.fixed + c.variable, c.income)));
  const detail = h('div', { class: 'cols-detail', 'aria-live': 'polite' });
  const area = h('div', { class: 'cols', role: 'group' });
  const buttons: HTMLButtonElement[] = [];
  const select = (i: number) => {
    const c = cols[i]!;
    buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    detail.replaceChildren(h('strong', {}, c.label),
      h('span', {}, h('i', { class: 'key-box series-1' }), `${labels.fixed} ${format(c.fixed)}`),
      h('span', {}, h('i', { class: 'key-box series-2' }), `${labels.variable} ${format(c.variable)}`),
      h('span', {}, h('i', { class: 'key-tick income' }), `${labels.income} ${format(c.income)}`));
  };
  cols.forEach((c, i) => {
    const stack = h('div', { class: 'col-stack' });
    const v = h('i', { class: 'series-2' }), f = h('i', { class: 'series-1' });
    v.style.height = `${(c.variable / max) * 100}%`;
    f.style.height = `${(c.fixed / max) * 100}%`;
    stack.style.setProperty('--d', `${i * 50}ms`);
    stack.append(v, f);
    if (c.income > 0) {
      const inc = h('b', { class: 'col-income' });
      inc.style.bottom = `${(Math.min(c.income, max) / max) * 100}%`;
      stack.append(inc);
    }
    const btn = h('button', { type: 'button', class: 'col', 'aria-label': `${c.label}: ${labels.spent} ${format(c.fixed + c.variable)}, ${labels.income} ${format(c.income)}` },
      stack, h('span', { class: 'col-label' }, c.label));
    btn.addEventListener('click', () => select(i));
    buttons.push(btn);
    area.append(btn);
  });
  if (cols.length) select(Math.max(0, Math.min(cols.length - 1, selected)));
  return h('figure', { class: 'chart' },
    h('div', { class: 'chart-legend' }, h('span', {}, h('i', { class: 'key-box series-1' }), labels.fixed),
      h('span', {}, h('i', { class: 'key-box series-2' }), labels.variable), h('span', {}, h('i', { class: 'key-tick income' }), labels.income)),
    area, detail);
}

// ---------- Donut (spending by category) ----------

export interface DonutOptions {
  /** Already sorted biggest first, at most 6 named parts plus the folded one (see topParts). */
  parts: Part[];
  format: (v: number) => string;
  /** What the chart shows, for screen readers. */
  label: string;
  /** Shown in the middle when nothing is picked, e.g. "Spent". */
  centerLabel: string;
  /** Extra line under a picked part, e.g. "Average $120 a month". */
  detail?: (p: Part) => string | null;
  /** Lead-in for the list of small categories folded into one slice, e.g. "Includes". */
  includesLabel: string;
}

/**
 * Donut chart with a legend that lists every part's amount and share. Tap a slice or a legend row
 * to pick it: the middle then shows its amount and share, and a line below says what it holds.
 * Tap it again to go back to the total. Colors go by position, like the segmented bar.
 */
export function donutChart(o: DonutOptions): HTMLElement {
  const total = o.parts.reduce((sum, p) => sum + p.value, 0);
  const size = 220, r = 84, stroke = 30;
  const cx = size / 2, cy = size / 2;
  const svg = s('svg', { class: 'donut-svg', viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': o.label });
  const cls = (p: Part, i: number) => (p.key === OTHER_KEY ? 'series-other' : `series-${i + 1}`);
  const arcs = donutArcs(o.parts.map((p) => p.value));
  const point = (a: number, rad = r) => `${(cx + rad * Math.sin(a)).toFixed(2)},${(cy - rad * Math.cos(a)).toFixed(2)}`;
  if (!o.parts.length) svg.append(s('circle', { cx, cy, r, class: 'donut-track' }));
  const segs: SVGElement[] = [];
  o.parts.forEach((p, i) => {
    const { start, end } = arcs[i]!;
    let seg: SVGElement;
    if (end - start >= Math.PI * 2 - 1e-6) {
      seg = s('circle', { cx, cy, r, pathLength: 1 });
    } else {
      const large = end - start > Math.PI ? 1 : 0;
      seg = s('path', { d: `M${point(start)}A${r},${r} 0 ${large} 1 ${point(end)}`, pathLength: 1 });
    }
    seg.setAttribute('class', `donut-seg ${cls(p, i)}`);
    tint(seg, p);
    seg.style.setProperty('--d', `${i * 70}ms`);
    seg.addEventListener('click', () => pick(i));
    segs.push(seg);
    svg.append(seg);
  });
  const centerName = h('span', { class: 'donut-name' }, o.centerLabel);
  const centerValue = h('strong', { class: 'donut-value' }, o.format(total));
  const centerPct = h('span', { class: 'donut-pct' });
  const center = h('div', { class: 'donut-center', 'aria-hidden': 'true' }, centerName, centerValue, centerPct);
  const ring = h('div', { class: 'donut-ring' }, svg, center);
  ring.style.setProperty('--ring', `${(stroke / size) * 100}%`);
  const readout = h('p', { class: 'donut-readout', 'aria-live': 'polite' });
  readout.hidden = true;

  const legend = h('ul', { class: 'seg-legend donut-legend' });
  const rows: HTMLButtonElement[] = [];
  o.parts.forEach((p, i) => {
    const pct = percentLabel(p.value, total);
    const btn = h('button', { type: 'button', class: 'donut-row', 'aria-pressed': 'false' },
      tint(h('i', { class: `key-box ${cls(p, i)}` }), p), h('span', { class: 'seg-name' }, p.label),
      h('span', { class: 'seg-pct' }, `${pct}%`), h('strong', { class: 'seg-amt' }, o.format(p.value)));
    btn.addEventListener('click', () => pick(i));
    rows.push(btn);
    legend.append(h('li', {}, btn));
  });

  // Long amounts ("30.252,11 US$") get a smaller size so they fit inside the ring on one line.
  const setCenterValue = (text: string) => {
    centerValue.textContent = text;
    centerValue.classList.toggle('long', text.length > 10);
    centerValue.classList.toggle('longer', text.length > 13);
  };
  setCenterValue(o.format(total));
  let active = -1;
  const pick = (i: number) => {
    active = active === i ? -1 : i;
    segs.forEach((g, k) => g.classList.toggle('on', k === active));
    svg.classList.toggle('picked', active >= 0);
    rows.forEach((b, k) => b.setAttribute('aria-pressed', String(k === active)));
    if (active < 0) {
      centerName.textContent = o.centerLabel;
      setCenterValue(o.format(total));
      centerPct.textContent = '';
      readout.hidden = true;
      return;
    }
    const p = o.parts[active]!;
    centerName.textContent = p.label;
    setCenterValue(o.format(p.value));
    centerPct.textContent = `${percentLabel(p.value, total)}%`;
    const lines: string[] = [];
    const extra = o.detail?.(p);
    if (extra) lines.push(extra);
    if (p.members?.length) lines.push(`${o.includesLabel}: ${p.members.map((m) => `${m.label} ${o.format(m.value)}`).join(', ')}`);
    readout.replaceChildren(h('strong', {}, p.label), ...lines.map((l) => h('span', {}, l)));
    readout.hidden = false;
  };

  return h('figure', { class: 'chart donut' }, ring, readout, legend);
}

// ---------- Sparkline (category trends, net worth on Home) ----------

/**
 * A tiny line with no axes, for a trend next to a number. Decorative: the numbers beside it carry
 * the meaning, so it is hidden from screen readers. Scaled from 0 (or the lowest value when it is
 * negative) to the highest, so a flat line means "about the same each month".
 */
export function sparkline(values: number[], opts: { width?: number; height?: number; color?: string; fromZero?: boolean } = {}): SVGSVGElement {
  const w = opts.width ?? 96, hgt = opts.height ?? 28, pad = 3;
  const svg = s('svg', { class: 'spark', viewBox: `0 0 ${w} ${hgt}`, width: w, height: hgt, 'aria-hidden': 'true', focusable: 'false' });
  if (opts.color && /^#[0-9a-f]{6}$/i.test(opts.color)) svg.style.setProperty('--c', opts.color);
  const vals = values.map((v) => (Number.isFinite(v) ? v : 0));
  if (!vals.length) return svg;
  const lo = opts.fromZero === false ? Math.min(...vals) : Math.min(0, ...vals), hi = Math.max(...vals);
  const x = (i: number) => (vals.length === 1 ? w / 2 : pad + (i / (vals.length - 1)) * (w - pad * 2));
  const y = (v: number) => hgt - pad - ((v - lo) / (hi - lo || 1)) * (hgt - pad * 2);
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  svg.append(s('path', { d: `${d}L${x(vals.length - 1).toFixed(1)},${hgt - pad}L${x(0).toFixed(1)},${hgt - pad}Z`, class: 'spark-area' }));
  svg.append(s('path', { d, class: 'spark-line animate', pathLength: 1 }));
  svg.append(s('circle', { cx: x(vals.length - 1), cy: y(vals[vals.length - 1]!), r: 2.6, class: 'spark-dot' }));
  return svg;
}

// ---------- Paired columns (cash flow: money in vs spending) ----------

export interface PairColumn { label: string; longLabel: string; income: number; spending: number }

/**
 * Two bars per month on one scale: money in and spending. Tap a month to read its numbers and what
 * was left over underneath. Spending above money in also gets a ▲ under the month, not only color.
 */
export function pairedColumns(cols: PairColumn[], format: (v: number) => string, labels: { income: string; spending: string; left: string; over: string }, selected = cols.length - 1): HTMLElement {
  const max = Math.max(1, ...cols.map((c) => Math.max(c.income, c.spending)));
  const detail = h('div', { class: 'cols-detail', 'aria-live': 'polite' });
  const area = h('div', { class: 'cols pair-cols', role: 'group' });
  const buttons: HTMLButtonElement[] = [];
  const select = (i: number) => {
    const c = cols[i]!;
    const net = c.income - c.spending;
    buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    detail.replaceChildren(h('strong', {}, c.longLabel),
      h('span', {}, h('i', { class: 'key-box pair-in' }), `${labels.income} ${format(c.income)}`),
      h('span', {}, h('i', { class: 'key-box pair-out' }), `${labels.spending} ${format(c.spending)}`),
      h('span', { class: net < 0 ? 'neg' : 'pos' }, `${net < 0 ? labels.over : labels.left} ${format(Math.abs(net))}`));
  };
  cols.forEach((c, i) => {
    const pair = h('div', { class: 'pair' });
    const inc = h('i', { class: 'pair-in' }), out = h('i', { class: 'pair-out' });
    inc.style.height = `${(c.income / max) * 100}%`;
    out.style.height = `${(c.spending / max) * 100}%`;
    pair.style.setProperty('--d', `${i * 45}ms`);
    pair.append(inc, out);
    const over = c.spending > c.income && c.spending > 0;
    const btn = h('button', { type: 'button', class: 'col', 'aria-label': `${c.longLabel}: ${labels.income} ${format(c.income)}, ${labels.spending} ${format(c.spending)}` },
      pair, h('span', { class: 'col-label' }, over ? `${c.label}▲` : c.label));
    btn.addEventListener('click', () => select(i));
    buttons.push(btn);
    area.append(btn);
  });
  if (cols.length) select(Math.max(0, Math.min(cols.length - 1, selected)));
  return h('figure', { class: 'chart' },
    h('div', { class: 'chart-legend' }, h('span', {}, h('i', { class: 'key-box pair-in' }), labels.income),
      h('span', {}, h('i', { class: 'key-box pair-out' }), labels.spending)),
    area, detail);
}

// ---------- Heat grid (spending by day of the week) ----------

export interface HeatCell { level: 0 | 1 | 2 | 3 | 4; label: string }
export interface HeatRow { label: string; cells: (HeatCell | null)[]; footer?: boolean }

/**
 * A grid of shaded cells: darker = more. Tap a cell to read it underneath. Every cell's full text
 * (date and amount) is its accessible name, so the grid reads without color.
 */
export function heatGrid(o: { columns: string[]; rows: HeatRow[]; label: string; scale: { less: string; more: string }; hint: string }): HTMLElement {
  const readout = h('p', { class: 'heat-readout', 'aria-live': 'polite' }, o.hint);
  const grid = h('div', { class: 'heat', role: 'group', 'aria-label': o.label });
  grid.style.setProperty('--cols', String(o.columns.length));
  grid.append(h('span', { class: 'heat-corner' }), ...o.columns.map((c) => h('span', { class: 'heat-col' }, c)));
  let picked: HTMLElement | null = null;
  o.rows.forEach((r, ri) => {
    grid.append(h('span', { class: `heat-row${r.footer ? ' foot' : ''}` }, r.label));
    r.cells.forEach((c, ci) => {
      if (!c) { grid.append(h('span', { class: 'heat-cell empty', 'aria-hidden': 'true' })); return; }
      const b = h('button', { type: 'button', class: `heat-cell heat-${c.level}${r.footer ? ' foot' : ''}`, 'aria-label': c.label });
      b.style.setProperty('--d', `${(ri + ci) * 12}ms`);
      b.addEventListener('click', () => {
        picked?.classList.remove('on');
        if (picked === b) { picked = null; readout.textContent = o.hint; return; }
        picked = b; b.classList.add('on'); readout.textContent = c.label;
      });
      grid.append(b);
    });
  });
  const scale = h('div', { class: 'heat-scale', 'aria-hidden': 'true' }, h('span', {}, o.scale.less),
    ...[0, 1, 2, 3, 4].map((l) => h('i', { class: `heat-cell heat-${l}` })), h('span', {}, o.scale.more));
  return h('figure', { class: 'chart' }, grid, scale, readout);
}

// ---------- Gauge (card utilization) ----------

/**
 * Half-circle gauge for a share of a limit (0..1, drawn up to 100%). `level` picks the color, and the
 * percentage is written in the middle, so it reads without color. A tick marks `mark` (e.g. 30%).
 */
export function gauge(o: { ratio: number; level: 'good' | 'high' | 'near'; text: string; label: string; mark?: number; size?: 'big' | 'small' }): HTMLElement {
  const r = 46, cx = 60, cy = 58;
  const svg = s('svg', { class: `gauge-svg ${o.level}`, viewBox: '0 0 120 66', role: 'img', 'aria-label': o.label });
  const arc = `M${cx - r},${cy}A${r},${r} 0 0 1 ${cx + r},${cy}`;
  const ratio = Math.max(0, Math.min(1, Number.isFinite(o.ratio) ? o.ratio : 0));
  svg.append(s('path', { d: arc, class: 'gauge-track', pathLength: 1 }));
  const fillPath = s('path', { d: arc, class: 'gauge-fill', pathLength: 1 });
  fillPath.style.setProperty('--r', String(ratio));
  if (ratio > 0) svg.append(fillPath);
  if (o.mark !== undefined) {
    const a = Math.PI * (1 - o.mark);
    const p = (rad: number) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy - rad * Math.sin(a)).toFixed(2)}`;
    svg.append(s('path', { d: `M${p(r - 9)}L${p(r + 9)}`, class: 'gauge-mark' }));
  }
  const txt = s('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', class: 'gauge-text' });
  txt.textContent = o.text;
  svg.append(txt);
  return h('div', { class: `gauge ${o.size ?? 'small'}` }, svg);
}
