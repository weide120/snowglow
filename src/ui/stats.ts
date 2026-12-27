import { Session } from '../game/session';
import { WINTER_DAYS, YEAR_DAYS } from '../sim/clock';
import { DayBook, sumOf } from '../sim/economy';
import { setHtml } from './panels';

/**
 * The statistics page of the money panel: how many came, what each day earned, what is in the
 * bank and how people left, day by day, with the seasons marked and a table of the seasons below.
 * One measure a chart, one scale a chart; every figure a chart shows can also be read in a table.
 */

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const euro = (v: number): string => `${v < -0.5 ? '−' : ''}€ ${Math.round(Math.abs(v)).toLocaleString('en')}`;
const compact = (v: number): string => {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1e6) return `${sign}${(a / 1e6).toFixed(a >= 1e7 || a % 1e6 === 0 ? 0 : 1)}M`;
  if (a >= 1000) return `${sign}${(a / 1000).toFixed(a >= 10_000 || a % 1000 === 0 ? 0 : 1)}k`;
  return `${sign}${Math.round(a).toLocaleString('en')}`;
};

/** Which season a day of the game belongs to. */
export function seasonOf(day: number): { winter: boolean; year: number; dayOf: number; name: string; short: string; first: number; last: number } {
  const year = Math.floor((day - 1) / YEAR_DAYS) + 1;
  const of = (day - 1) % YEAR_DAYS;
  const winter = of < WINTER_DAYS;
  const start = (year - 1) * YEAR_DAYS + 1;
  return {
    winter,
    year,
    dayOf: winter ? of + 1 : of - WINTER_DAYS + 1,
    // (the twenty days of winter, and the twenty from May to November)
    name: `${winter ? 'Winter' : 'May to November'} ${year}`,
    short: `${winter ? 'W' : 'S'}${year}`,
    first: winter ? start : start + WINTER_DAYS,
    last: winter ? start + WINTER_DAYS - 1 : start + YEAR_DAYS - 1,
  };
}

/** A round number at or above `v` that divides into two or four even steps. */
function niceTop(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 4, 5, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

interface Series {
  id: string;
  title: string;
  days: number[];
  values: number[];
  form: 'columns' | 'result' | 'line';
  fmt(v: number): string;
  /** for a line with a fixed scale */
  top?: number;
}

const W = 280;
const H = 112;
const X0 = 34;
const X1 = 276;
const Y0 = 8;
const Y1 = 80;

/** One chart card: a title, the plot, and the seasons under it. */
function card(s: Series): string {
  const n = s.values.length;
  if (!n) return `<figure class="chart" data-chart="${s.id}"><figcaption><b>${esc(s.title)}</b></figcaption><p class="none">Nothing to show yet: the first day is still running.</p></figure>`;
  let lo = 0;
  let hi = 0;
  for (const v of s.values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const top = s.top ?? niceTop(Math.max(hi, -lo * (s.form === 'result' ? 1 : 0), 1));
  const bottom = lo < 0 ? -niceTop(-lo) : 0;
  const y = (v: number) => Y1 - ((v - bottom) / (top - bottom)) * (Y1 - Y0);
  const slot = (X1 - X0) / n;
  const x = (i: number) => X0 + slot * (i + 0.5);
  let g = '';
  // gridlines and their figures: the top, the middle of the positive side, zero, and the bottom if there is one
  const ticks = [top, top / 2, 0];
  if (bottom < 0) ticks.push(bottom);
  for (const t of ticks) {
    g += `<line class="grid${t === 0 ? ' zero' : ''}" x1="${X0}" x2="${X1}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/>`;
    g += `<text class="tick" x="${X0 - 5}" y="${(y(t) + 3.2).toFixed(1)}" text-anchor="end">${esc(compact(t))}</text>`;
  }
  if (s.form === 'line') {
    let d = '';
    for (let i = 0; i < n; i++) d += `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.values[i]).toFixed(1)}`;
    if (n === 1) d += `L${(x(0) + 0.1).toFixed(1)},${y(s.values[0]).toFixed(1)}`;
    g += `<path class="wash" d="${d}L${x(n - 1).toFixed(1)},${y(0).toFixed(1)}L${x(0).toFixed(1)},${y(0).toFixed(1)}Z"/>`;
    g += `<path class="line" d="${d}"/>`;
    // the last figure is the one that matters: a dot on it, ringed in the plate's colour
    g += `<circle class="end" cx="${x(n - 1).toFixed(1)}" cy="${y(s.values[n - 1]).toFixed(1)}" r="4"/>`;
  } else {
    const w = Math.max(1, Math.min(14, slot - (slot > 4 ? 2 : slot > 2.2 ? 1 : 0.4)));
    const r = Math.min(2.5, w / 2);
    for (let i = 0; i < n; i++) {
      const v = s.values[i];
      if (!v) continue;
      const xa = x(i) - w / 2;
      const base = y(0);
      const tip = y(v);
      const up = v > 0;
      const len = Math.abs(base - tip);
      const rr = Math.min(r, len);
      const cls = s.form === 'result' && !up ? 'bar neg' : 'bar';
      // square at the baseline, rounded at the end that carries the figure
      g += up
        ? `<path class="${cls}" d="M${xa.toFixed(2)},${base.toFixed(1)}V${(tip + rr).toFixed(1)}Q${xa.toFixed(2)},${tip.toFixed(1)} ${(xa + rr).toFixed(2)},${tip.toFixed(1)}H${(xa + w - rr).toFixed(2)}Q${(xa + w).toFixed(2)},${tip.toFixed(1)} ${(xa + w).toFixed(2)},${(tip + rr).toFixed(1)}V${base.toFixed(1)}Z"/>`
        : `<path class="${cls}" d="M${xa.toFixed(2)},${base.toFixed(1)}V${(tip - rr).toFixed(1)}Q${xa.toFixed(2)},${tip.toFixed(1)} ${(xa + rr).toFixed(2)},${tip.toFixed(1)}H${(xa + w - rr).toFixed(2)}Q${(xa + w).toFixed(2)},${tip.toFixed(1)} ${(xa + w).toFixed(2)},${(tip - rr).toFixed(1)}V${base.toFixed(1)}Z"/>`;
    }
  }
  // the seasons along the bottom: a mark where one ends, its name under the middle of it
  let i0 = 0;
  for (let i = 1; i <= n; i++) {
    if (i < n && seasonOf(s.days[i]).first === seasonOf(s.days[i0]).first) continue;
    const se = seasonOf(s.days[i0]);
    const xa = X0 + slot * i0;
    const xb = X0 + slot * i;
    if (i < n) g += `<line class="split" x1="${xb.toFixed(1)}" x2="${xb.toFixed(1)}" y1="${Y0}" y2="${Y1 + 9}"/>`;
    if (xb - xa >= 46) g += `<text class="season" x="${((xa + xb) / 2).toFixed(1)}" y="${Y1 + 18}" text-anchor="middle">${esc(se.name)}</text>`;
    else if (xb - xa >= 16) g += `<text class="season" x="${((xa + xb) / 2).toFixed(1)}" y="${Y1 + 18}" text-anchor="middle">${esc(se.short)}</text>`;
    i0 = i;
  }
  const last = s.values[n - 1];
  return `<figure class="chart" data-chart="${s.id}" data-n="${n}">
    <figcaption><b>${esc(s.title)}</b><span>${esc(s.fmt(last))} ${n > 1 ? 'yesterday' : 'on the first day'}</span></figcaption>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.title)}, ${n} days. The figures are in the table below.">${g}<line class="cross" x1="0" x2="0" y1="${Y0}" y2="${Y1}" visibility="hidden"/></svg>
    <div class="tip" hidden></div>
  </figure>`;
}

export function statsView(root: HTMLElement, session: Session): () => void {
  let range = 'year';
  root.innerHTML = `
    <div class="seg small" data-seg="range"><button data-v="30">30 days</button><button data-v="year">This year</button><button data-v="all">All</button></div>
    <dl class="figs" data-s="kpi"></dl>
    <div data-s="charts"></div>
    <h3>Years</h3>
    <table class="ledger seasons" data-s="seasons"></table>
    <details class="daily"><summary>Day by day</summary><table class="ledger seasons" data-s="daily"></table></details>`;
  const $ = (name: string) => root.querySelector(`[data-s="${name}"]`) as HTMLElement;
  /** what the charts on screen were drawn from, for the pointer */
  let shown: Series[] = [];

  root.addEventListener('click', (e) => {
    const v = ((e.target as HTMLElement).closest('[data-seg="range"] [data-v]') as HTMLElement | null)?.dataset.v;
    if (v) {
      range = v;
      update();
    }
  });

  // one hairline and one readout per chart: the pointer picks the day, never has to hit a mark
  const clear = (fig: Element) => {
    fig.querySelector('.cross')?.setAttribute('visibility', 'hidden');
    const tip = fig.querySelector('.tip') as HTMLElement | null;
    if (tip) tip.hidden = true;
  };
  root.addEventListener('pointermove', (e) => {
    const fig = (e.target as HTMLElement).closest('.chart') as HTMLElement | null;
    root.querySelectorAll('.chart').forEach((f) => f !== fig && clear(f));
    const svg = fig?.querySelector('svg');
    const s = shown.find((q) => q.id === fig?.dataset.chart);
    if (!fig || !svg || !s || !s.values.length) return;
    const box = svg.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const n = s.values.length;
    const slot = (X1 - X0) / n;
    const i = Math.min(n - 1, Math.max(0, Math.floor((px - X0) / slot)));
    const cx = X0 + slot * (i + 0.5);
    const cross = fig.querySelector('.cross') as SVGLineElement;
    // a hairline on a line, a band the width of the day behind a column
    cross.classList.toggle('band', s.form !== 'line');
    cross.style.strokeWidth = s.form === 'line' ? '' : `${Math.max(3, slot).toFixed(1)}`;
    cross.setAttribute('x1', cx.toFixed(1));
    cross.setAttribute('x2', cx.toFixed(1));
    cross.setAttribute('visibility', 'visible');
    const tip = fig.querySelector('.tip') as HTMLElement;
    const se = seasonOf(s.days[i]);
    tip.textContent = '';
    const b = document.createElement('b');
    b.textContent = s.fmt(s.values[i]);
    const span = document.createElement('span');
    span.textContent = `${se.name}, day ${se.dayOf}`;
    tip.append(b, span);
    tip.hidden = false;
    const left = (cx / W) * box.width;
    tip.style.left = `${Math.min(box.width - 6, Math.max(6, left))}px`;
    tip.dataset.side = cx > W * 0.62 ? 'left' : 'right';
  });
  root.addEventListener('pointerleave', () => root.querySelectorAll('.chart').forEach(clear));

  const update = () => {
    const eco = session.economy;
    const clock = session.clock;
    root.querySelectorAll<HTMLElement>('[data-seg="range"] button').forEach((b) => b.classList.toggle('on', b.dataset.v === range));
    const all = eco.days;
    const from = range === '30' ? clock.day - 30 : range === 'year' ? (clock.year - 1) * YEAR_DAYS + 1 : -Infinity;
    const days = all.filter((d) => d.day >= from);
    const mood = session.people.history.filter((d) => d.day >= from);
    const result = (d: DayBook) => sumOf(d.inc) - sumOf(d.cost);

    let visitors = 0;
    let income = 0;
    let profit = 0;
    let best: DayBook | null = null;
    for (const d of days) {
      visitors += d.visitors;
      income += sumOf(d.inc);
      profit += result(d);
      if (!best || d.visitors > best.visitors) best = d;
    }
    const span = range === '30' ? '30 days' : range === 'year' ? `year ${clock.year}` : 'all days';
    setHtml(
      $('kpi'),
      `<div><dt>Visitors, ${esc(span)}</dt><dd>${visitors.toLocaleString('en')}</dd></div>
       <div><dt>${profit < 0 ? 'Loss' : 'Profit'}</dt><dd data-tone="${profit < 0 ? 'warn' : ''}">${euro(profit)}</dd></div>
       <div><dt>Taken per visitor</dt><dd>${visitors ? `€ ${(income / visitors).toFixed(1)}` : '–'}</dd></div>
       <div><dt>Busiest day</dt><dd>${best ? `${best.visitors.toLocaleString('en')} <small>${esc(seasonOf(best.day).short)}, day ${seasonOf(best.day).dayOf}</small>` : '–'}</dd></div>`,
    );

    shown = [
      { id: 'visitors', title: 'Visitors a day', form: 'columns', days: days.map((d) => d.day), values: days.map((d) => d.visitors), fmt: (v) => `${Math.round(v).toLocaleString('en')} visitors` },
      { id: 'result', title: 'Profit or loss a day', form: 'result', days: days.map((d) => d.day), values: days.map((d) => Math.round(result(d))), fmt: (v) => `${v < 0 ? 'Loss' : 'Profit'} ${euro(Math.abs(v))}` },
      { id: 'bank', title: 'Money in the bank', form: 'line', days: days.map((d) => d.day), values: days.map((d) => Math.round(d.cashEnd)), fmt: (v) => euro(v) },
      { id: 'mood', title: 'How people left', form: 'line', top: 100, days: mood.map((d) => d.day), values: mood.map((d) => Math.round(d.mood)), fmt: (v) => `Mood ${Math.round(v)} of 100` },
    ];
    setHtml($('charts'), shown.map(card).join(''));

    // every season there are days of, newest first: the same figures as the charts, as a table
    const seasons = new Map<number, { name: string; visitors: number; income: number; profit: number; days: number }>();
    for (const d of all) {
      const se = seasonOf(d.day);
      const row = seasons.get(se.first) ?? { name: se.name, visitors: 0, income: 0, profit: 0, days: 0 };
      row.visitors += d.visitors;
      row.income += sumOf(d.inc);
      row.profit += result(d);
      row.days++;
      seasons.set(se.first, row);
    }
    const now = seasonOf(clock.day).first;
    let rows = '<tr class="head"><td>Year</td><td>Visitors</td><td>Income</td><td>Result</td></tr>';
    for (const [first, r] of [...seasons].sort((a, b) => b[0] - a[0])) {
      rows += `<tr><td>${esc(r.name)}${first === now ? ' <small>so far</small>' : ''}</td><td>${r.visitors.toLocaleString('en')}</td><td>${esc(compact(r.income))}</td><td data-tone="${r.profit < 0 ? 'warn' : ''}">${esc(euro(r.profit))}</td></tr>`;
    }
    setHtml($('seasons'), seasons.size ? rows : '<tr><td>No day is finished yet.</td></tr>');

    let daily = '<tr class="head"><td>Day</td><td>Visitors</td><td>Result</td><td>Bank</td></tr>';
    for (let i = days.length - 1; i >= 0; i--) {
      const d = days[i];
      const se = seasonOf(d.day);
      daily += `<tr><td>${esc(se.short)}, day ${se.dayOf}</td><td>${d.visitors.toLocaleString('en')}</td><td data-tone="${result(d) < 0 ? 'warn' : ''}">${esc(euro(result(d)))}</td><td>${esc(compact(d.cashEnd))}</td></tr>`;
    }
    setHtml($('daily'), daily);
  };
  return update;
}
