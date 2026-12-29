import { Session } from '../game/session';
import { COST_ROWS, DayBook, Economy, GROOMER_AREA, GROOMER_PRICE, INCOME_ROWS, MARKETING, OVERDRAFT_RATE, RENTAL_ID, RENTAL_PRICE, SCHOOL_ID, SCHOOL_PRICE, sumOf } from '../sim/economy';
import { DRIVER_NIGHT, FUEL_PER_HA, GROOM_MARKS, groomArea, groomDue } from '../sim/grooming';
import { BUILDING_TYPES, BUS_MOST, Building, PARKING_FEES, PER_CAR, PER_CAR_SHARED, Resort, Run, TRANSPORT, Transport, seatsOf, servesGuests } from '../sim/resort';
import { VENUE_WORD, hamletLink, hamletReached, villageLinks } from '../sim/village';
import { TRADES, tradeInSeason } from '../sim/trades';
import type { House } from '../gen/houses';
import { CLASS_HEX } from '../render/overlays';
import { HudPanel, Tone } from './hud';
import { folds, setHtml } from './panels';
import { statsView } from './stats';
import { AHEAD_SHARE, BEGINNER, CLAIMS, COACH_COMES, EVENING_IN_PASS, EVENING_PULL, FIX_DAYS, HALF_DAY, HOLDER_DAYS, KIND_WORD, LOCALS_PRICE, LOCAL_DAYS, PEAK, PEAK_FELT, RAIL_COMES, SEASON, Tickets, dayInfo, seasonDays } from '../sim/management';

/** How something stands against what it cost, in a phrase: for the rows of the shops and houses. */
export function paidLine(eco: Economy, id: number): string {
  const p = eco.payback(id);
  const k = (v: number) => `€ ${Math.round(v / 1000).toLocaleString('en')} k`.replace('-', '\u2212');
  if (p.paidDay) return `paid for itself, ${k(p.net - p.cost)} above its cost`;
  return `brought in ${k(p.net)} of the ${k(p.cost)} it cost`;
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Money in full: € 12,345, with a true minus sign. */
export const euro = (v: number): string => `${v < -0.5 ? '−' : ''}€ ${Math.round(Math.abs(v)).toLocaleString('en')}`;
/** Money at a glance: € 1.25 M, € 450 k, € 900. */
export const euroShort = (v: number): string => {
  const a = Math.abs(v);
  const sign = v < -0.5 ? '−' : '';
  return a >= 1e6 ? `${sign}€ ${(a / 1e6).toFixed(2)} M` : a >= 10_000 ? `${sign}€ ${Math.round(a / 1000)} k` : `${sign}€ ${Math.round(a).toLocaleString('en')}`;
};
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/** Sum several days' books into one. */
function total(days: DayBook[]): DayBook {
  const out: DayBook = { day: 0, inc: {}, cost: {}, built: 0, sold: 0, borrowed: 0, repaid: 0, visitors: 0, cashEnd: 0 };
  for (const d of days) {
    for (const k in d.inc) out.inc[k] = (out.inc[k] ?? 0) + d.inc[k];
    for (const k in d.cost) out.cost[k] = (out.cost[k] ?? 0) + d.cost[k];
    out.built += d.built;
    out.sold += d.sold;
    out.borrowed += d.borrowed;
    out.repaid += d.repaid;
    out.visitors += d.visitors;
  }
  return out;
}

/** The kinds of ticket, in the order the table lists them. */
const TICKET_NAMES: [string, string][] = [
  ['day', 'Day pass'],
  ['afternoon', 'Afternoon'],
  ['beginner', 'Beginners'],
  ['upgrade', 'Beginners, made up to a day pass'],
  ['lodger', 'Guests who sleep here'],
  ['ahead', 'Bought ahead'],
  ['rail', 'By train'],
  ['coach', 'By coach'],
  ['holder', 'Season and locals’ pass'],
  ['evening', 'Evening'],
  ['foot', 'On foot'],
  ['bike', 'With a bike'],
  ['track', 'Cross-country track'],
];
/** What the owner can put on the pass or take off it: one row each, with its steps. */
const OPTS: { key: string; name: string; steps: [number, string][] }[] = [
  { key: 'peak', name: 'Weekends, holidays', steps: [[0, 'none'], [1, '+10 %'], [2, '+20 %']] },
  { key: 'weekday', name: 'Weekdays', steps: [[0, 'none'], [0.1, '−10 %'], [0.2, '−20 %'], [0.3, '−30 %']] },
  { key: 'partOpen', name: 'Part shut', steps: [[0, 'none'], [0.5, 'half'], [1, 'in step']] },
  { key: 'half', name: 'Afternoon', steps: HALF_DAY.map((h, k) => [k, h.price === 1 ? 'none' : `${Math.round(h.price * 100)} %`] as [number, string]) },
  { key: 'evening', name: 'Evening', steps: [[0.4, '40 %'], [0.5, '50 %'], [0.6, '60 %'], [0, 'in pass']] },
  { key: 'beginner', name: 'Beginners', steps: [[0, 'none'], [0.6, '60 %'], [0.5, '50 %'], [0.4, '40 %']] },
  { key: 'lodgers', name: 'Staying guests', steps: [[0, 'none'], [0.1, '−10 %'], [0.15, '−15 %'], [0.2, '−20 %']] },
  { key: 'ahead', name: 'Bought ahead', steps: [[0, 'none'], [0.1, '−10 %'], [0.2, '−20 %'], [0.3, '−30 %']] },
  { key: 'rail', name: 'By train', steps: [[0.1, '−10 %'], [0.2, '−20 %'], [0.3, '−30 %']] },
  { key: 'coach', name: 'By coach', steps: [[0.1, '−10 %'], [0.2, '−20 %'], [0.3, '−30 %']] },
];
const HOW_TICKETS = `
<p>A day here is worth what there is to ski today (kilometres of run open, comfortable lifts), the places to eat, the things to do, the resort’s name, the snow and the weather. People differ: priced at what the day is worth, half of those who think of coming buy; cheaper, more of them do.</p>
<p><b>Weekends and holiday weeks.</b> Those who come then have only those days: of a surcharge they feel about a quarter. <b>Weekdays</b> are the quiet days, and what is taken off then is felt in full.</p>
<p><b>Part shut.</b> In step, the pass falls by as much as the day is worth less, so as many come as with every run open. At none the price stays and fewer come. It never falls by more than half.</p>
<p><b>Afternoon.</b> With no afternoon ticket hardly anyone comes after midday. At half price some who would have come at nine come at one, and the morning queue is shorter.</p>
<p><b>Evening.</b> Needs a floodlit run. In the pass, nobody pays again in the evening: more come, and the day pass is worth a little more.</p>
<p><b>Beginners.</b> A ticket for the carpets and drag lifts alone, sold where one is a walk from a way in. Whoever wants further up pays the difference. Beginners take lessons and hire skis.</p>
<p><b>Staying guests.</b> Those who sleep in the resort buy a pass every morning. A rate of their own fills the beds better.</p>
<p><b>Bought ahead.</b> Those who book have paid: most come whatever the weather, and are on the mountain on days the others stay at home.</p>
<p><b>Season and locals’ passes</b> are paid on the first morning of the winter. Their holders come about twice as often and pay nothing more at the till.</p>`;

/** Cash, the price of a pass, the accounts, and the bank. */
export function financePanel(session: Session, toast: (text: string) => void): HudPanel {
  return {
    title: 'Money',
    build(root) {
      const eco = session.economy;
      const clock = session.clock;
      let span = 'today';
      let amount = 100_000;
      let years = 4;
      let bullet = false;
      root.innerHTML = `
        <div class="seg small views" data-seg="view"><button data-v="books">Accounts</button><button data-v="tickets">Tickets</button><button data-v="plan">Contracts</button><button data-v="stats">Statistics</button></div>
        <div data-view="stats" hidden></div>
        <div data-view="tickets" hidden>
        <dl class="figs" data-s="tixtop"></dl>
        <h3>Day pass</h3>
        <label class="slide"><input type="range" min="10" max="80" step="1" data-in="pass" aria-label="Price of a day pass"/><output data-s="pass"></output></label>
        <p class="note" data-s="passnote"></p>
        <h3>Ticket for people on foot</h3>
        <label class="slide"><input type="range" min="4" max="30" step="1" data-in="summer" aria-label="Price of a ticket for people on foot"/><output data-s="summer"></output></label>
        <p class="note" data-s="summernote"></p>
        <div class="headrow"><h3>Tickets sold</h3><div class="seg small" data-seg="tixday"><button data-v="today">Today</button><button data-v="yesterday">Yesterday</button></div></div>
        <table class="ledger seasons" data-s="tix"></table>
        <h3>Discounts and surcharges</h3>
        <div class="opts">${OPTS.map((o) => `<div class="opt" data-opt="${o.key}"><b>${o.name}</b><div class="seg small" data-seg="tk:${o.key}">${o.steps.map(([v, n]) => `<button data-v="${v}">${n}</button>`).join('')}</div><span></span></div>`).join('')}</div>
        <p class="note">Nobody gets two of them: each guest pays the least of those they can have.</p>
        <h3>Season pass</h3>
        <div class="seg small" data-seg="season">${SEASON.map((h, k) => `<button data-v="${k}">${h.name}</button>`).join('')}</div>
        <p class="note" data-s="seasonnote"></p>
        <div class="stage"><button class="btn" data-act="season" hidden></button></div>
        <h3>Locals’ pass</h3>
        <div class="seg small" data-seg="locals"><button data-v="0">Not offered</button><button data-v="1">€ ${LOCALS_PRICE} a winter</button></div>
        <p class="note" data-s="localsnote"></p>
        <div class="stage"><button class="btn" data-act="locals" hidden></button></div>
        <h3>The year</h3>
        <div class="cal" data-s="cal"></div>
        <p class="note cal-key"><span><i></i>weekday</span><span><i class="we"></i>weekend</span><span><i class="hol"></i>holiday week</span><span>the taller, the more think of coming</span></p>
        <p class="note" data-s="calnote"></p>
        <details class="how" data-fold="tickets"><summary>How tickets work</summary>${HOW_TICKETS}</details>
        </div>
        <div data-view="plan" hidden>
        <h3>Offers and contracts</h3>
        <div class="loans" data-s="deals"></div>
        <h3>Power</h3>
        <div class="spark" data-s="power"></div>
        <p class="note" data-s="powernote"></p>
        <button class="btn" data-act="fix"></button>
        <h3>Insurance</h3>
        <p class="note" data-s="insnote"></p>
        </div>
        <div data-view="books">
        <dl class="figs" data-s="top"></dl>
        <p class="alert" data-s="alert" hidden></p>
        <h3>Accounts</h3>
        <div class="seg small" data-seg="span"><button data-v="today">Today</button><button data-v="yesterday">Yesterday</button><button data-v="week">7 days</button><button data-v="season">Year</button></div>
        <table class="ledger" data-s="ledger"></table>
        <h3>Bank</h3>
        <div data-s="bank"></div>
        <div class="loans" data-s="loans"></div>
        <h3>Borrow</h3>
        <label class="slide"><input type="range" min="50000" max="500000" step="10000" data-in="amount" aria-label="Amount to borrow"/><output data-s="amount"></output></label>
        <div class="pair"><div class="seg small" data-seg="years"><button data-v="2">2</button><button data-v="4">4</button><button data-v="6">6</button><button data-v="8">8 winters</button></div><div class="seg small" data-seg="bullet"><button data-v="0">Yearly</button><button data-v="1">At the end</button></div></div>
        <p class="note" data-s="offer"></p>
        <button class="btn" data-act="borrow">Borrow</button>
        </div>`;
      let view = 'books';
      let tixDay = 'yesterday';
      const manage = session.manage;
      const resort = session.resort;
      const ppl = session.people;
      folds(root);
      // (a season pass and a locals' pass are sold the moment they are offered: chosen first, then confirmed)
      let wantSeason = manage.season;
      let wantLocals = manage.locals;
      const stats = statsView(root.querySelector('[data-view="stats"]') as HTMLElement, session);
      const $ = (name: string) => root.querySelector(`[data-s="${name}"]`) as HTMLElement;
      const pass = root.querySelector('[data-in="pass"]') as HTMLInputElement;
      const amt = root.querySelector('[data-in="amount"]') as HTMLInputElement;
      const borrow = root.querySelector('[data-act="borrow"]') as HTMLButtonElement;
      pass.value = String(eco.passPrice);
      pass.addEventListener('input', () => {
        eco.passPrice = Number(pass.value);
        update();
      });
      const summer = root.querySelector('[data-in="summer"]') as HTMLInputElement;
      summer.value = String(eco.summerPrice);
      summer.addEventListener('input', () => {
        eco.summerPrice = Number(summer.value);
        update();
      });
      amt.addEventListener('input', () => {
        amount = Number(amt.value);
        update();
      });
      root.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const seg = t.closest('[data-seg]') as HTMLElement | null;
        const v = (t.closest('[data-v]') as HTMLElement | null)?.dataset.v;
        if (seg && v !== undefined) {
          if (seg.dataset.seg === 'span') span = v;
          else if (seg.dataset.seg === 'view') view = v;
          else if (seg.dataset.seg === 'range') return;
          else if (seg.dataset.seg === 'tixday') tixDay = v;
          else if (seg.dataset.seg === 'tk:peak') manage.setPeak(Number(v));
          else if (seg.dataset.seg === 'tk:half') manage.setHalfDay(Number(v));
          else if (seg.dataset.seg?.startsWith('tk:')) manage.setTicket(seg.dataset.seg.slice(3) as keyof Tickets, Number(v));
          else if (seg.dataset.seg === 'season') wantSeason = Number(v);
          else if (seg.dataset.seg === 'locals') wantLocals = v === '1';
          else if (seg.dataset.seg === 'years') years = Number(v);
          else bullet = v === '1';
        }
        const repay = (t.closest('[data-repay]') as HTMLElement | null)?.dataset.repay;
        if (repay) {
          const [id, how] = repay.split(':');
          const loan = eco.loans.find((l) => l.id === Number(id));
          if (loan) {
            const want = how === 'all' ? loan.principal : Math.min(loan.principal, 50_000);
            if (eco.cash < want) toast(`There is only ${euro(Math.max(0, eco.cash))} in the bank`);
            eco.repay(loan.id, want);
          }
        }
        if (t.closest('[data-act="season"]')) {
          const sold = manage.seasonSold;
          manage.setSeason(wantSeason);
          if (manage.seasonSold && manage.seasonSold !== sold) toast(`${manage.seasonSold.holders} season passes sold`);
        }
        if (t.closest('[data-act="locals"]')) {
          const sold = manage.localsSold;
          manage.setLocals(wantLocals);
          if (manage.localsSold && manage.localsSold !== sold) toast(`${manage.localsSold.n} locals’ passes sold`);
        }
        if (t.closest('[data-act="fix"]') && !manage.isFixed) {
          manage.fixPower();
          toast(`Power fixed at ${manage.power.toFixed(2)} of the usual price for ${FIX_DAYS} days`);
        }
        const deal = (t.closest('[data-deal]') as HTMLElement | null)?.dataset.deal;
        if (deal) {
          const [what, id] = deal.split(':');
          if (what === 'accept') {
            const o = manage.offers.find((x) => x.id === Number(id));
            if (o && manage.accept(o.id)) toast(`Agreed with ${o.who}`);
          } else if (what === 'decline') manage.decline(Number(id));
          else if (what === 'cancel') manage.cancel(Number(id));
        }
        if (t.closest('[data-act="borrow"]')) {
          if (eco.borrow(amount, years, bullet)) toast(`${euro(amount)} borrowed over ${years} winters`);
        }
        update();
      });

      const on = (seg: string, v: string | number) => root.querySelectorAll<HTMLElement>(`[data-seg="${seg}"] button`).forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
      /** Money as a price reads: € 28, € 23.90. */
      const price = (v: number): string => `€ ${v.toFixed(Math.abs(v - Math.round(v)) < 0.005 ? 0 : 2)}`;
      const pc = (v: number): number => Math.round(v * 100);
      /** The prices, what was sold, the discounts, the passes for a winter, and the calendar they all hang on. */
      const tickets = () => {
        const info = manage.today;
        const days = seasonDays(clock.day);
        const winter = clock.winter;
        const more = (f: number) => (Math.abs(f - 1) < 0.005 ? 'as many as on an ordinary day' : `about ${Math.round(Math.abs(f - 1) * 100)} % ${f > 1 ? 'more' : 'fewer'} than on an ordinary day`);
        setHtml(
          $('cal'),
          days
            .map((d) => {
              const cls = [d.weekend ? 'we' : '', d.holiday ? 'hol' : '', d.day === clock.day ? 'now' : d.day < clock.day ? 'past' : ''].filter(Boolean).join(' ');
              const h = Math.round(6 + ((d.visitors - 0.75) / 0.6) * 28);
              return `<div class="${cls}" title="${d.weekday}${d.holiday ? `, ${d.holiday}` : ''}: ${more(d.visitors)} think of coming"><i style="height:${h}px"></i><b>${d.weekday[0]}</b><span>${d.day - days[0].day + 1}</span></div>`;
            })
            .join(''),
        );
        const busyDays = days.filter((d) => d.kind !== 'weekday').length;
        const next = days.find((d) => d.day > clock.day && d.kind !== 'weekday');
        const holidays = [...new Set(days.filter((d) => d.holiday).map((d) => d.holiday))];
        const span = (name: string) => {
          const of = days.filter((d) => d.holiday === name).map((d) => d.day - days[0].day + 1);
          return of.length > 1 ? `days ${of[0]}–${of[of.length - 1]}` : `day ${of[0]}`;
        };
        $('calnote').textContent = `Today is ${info.kind === 'weekday' ? `a ${info.weekday}` : `${info.weekday}${info.holiday ? `, in ${info.holiday}` : ''}`}: ${more(info.visitors)} think of coming${info.holiday ? ', and the beds fill a quarter better' : ''}.${info.kind === 'weekday' && next ? ` The next busy day is ${next.weekday}, ${next.day - clock.day === 1 ? 'tomorrow' : `in ${next.day - clock.day} days`}.` : ''} Holiday weeks this ${winter ? 'winter' : 'summer'}: ${holidays.map((n) => `${n} (${span(n)})`).join(', ')}.${manage.racePictures ? ' The race is still talked about: a few more come for it.' : ''}`;


        // the figures that matter: what a day is worth, what the pass costs today, how many buy, how many were sold
        const last = eco.days[eco.days.length - 1];
        const ski = resort.skiing;
        const worth = ski ? eco.dayValue : eco.summerValue;
        const whole = eco.fullValue;
        const share = ski ? eco.acceptance() : eco.summerAcceptance();
        const why: string[] = [];
        if (eco.surcharge > 0) why.push(`${KIND_WORD[info.kind]} +${pc(eco.surcharge)} %`);
        if (eco.surcharge < 0) why.push(`a weekday −${pc(-eco.surcharge)} %`);
        if (ski && eco.partOff > 0.005) why.push(`part shut −${pc(eco.partOff)} %`);
        const count = (b?: DayBook): [number, number] => Object.values(b?.tickets ?? {}).reduce((a, c) => [a[0] + c[0], a[1] + c[1]] as [number, number], [0, 0] as [number, number]);
        const soldDay = count(last ?? eco.today);
        setHtml(
          $('tixtop'),
          `<div><dt>${ski ? 'A day is worth' : 'A day on foot is worth'}</dt><dd>${price(Math.round(worth * 10) / 10)}${ski && whole - worth > 0.05 ? `<small>${price(Math.round(whole * 10) / 10)} with every run open</small>` : ''}</dd></div>` +
            `<div><dt>${ski ? 'Day pass today' : 'On foot today'}</dt><dd>${price(ski ? eco.priceToday : eco.summerToday)}${why.length ? `<small>${why.join(', ')}</small>` : ''}</dd></div>` +
            `<div><dt>Buy</dt><dd>${pc(share)} in 100<small>of those who think of coming</small></dd></div>` +
            `<div><dt>Sold ${last ? 'yesterday' : 'today'}</dt><dd>${soldDay[0].toLocaleString('en')}<small>${euro(soldDay[1])}</small></dd></div>`,
        );

        // the two prices
        if (document.activeElement !== pass) pass.value = String(eco.passPrice);
        $('pass').textContent = `€ ${eco.passPrice}`;
        const verdict = share > 0.93 ? 'You could ask more.' : share > 0.62 ? '' : share > 0.35 ? 'Many stay away at this price.' : 'Far too dear: the mountain will be empty.';
        // (what two euros either way would do, as today stands)
        const at = (d: number) => pc(eco.acceptance((eco.priceFelt * (eco.passPrice + d)) / eco.passPrice));
        $('passnote').textContent = ski ? `At € ${eco.passPrice - 2}, ${at(-2)} in 100 would buy; at € ${eco.passPrice + 2}, ${at(2)}. ${verdict}` : 'Nothing is skied today: nobody buys one.';
        if (document.activeElement !== summer) summer.value = String(eco.summerPrice);
        $('summer').textContent = `€ ${eco.summerPrice}`;
        const sShare = eco.summerAcceptance();
        const sVerdict = sShare > 0.93 ? 'You could ask more.' : sShare > 0.6 ? '' : sShare > 0.35 ? 'Many stay away at this price.' : 'Far too dear.';
        $('summernote').textContent = `Sold all year to whoever comes to walk; with a bike it is twice as much. A day on foot is worth about ${price(Math.round(eco.summerValue))}: ${pc(sShare)} in 100 buy. ${sVerdict}`;

        // what was sold, by kind
        if (!last) tixDay = 'today';
        on('tixday', tixDay);
        const book = tixDay === 'today' ? eco.today : last;
        const t = book?.tickets ?? {};
        let rows = '<tr class="head"><td>Ticket</td><td>Sold</td><td>Each</td><td>Took</td><td>Taken off</td></tr>';
        const all = [0, 0, 0];
        for (const [id, name] of TICKET_NAMES) {
          const c = t[id];
          if (!c) continue;
          for (let k = 0; k < 3; k++) all[k] += c[k];
          rows += `<tr><td>${name}</td><td>${c[0].toLocaleString('en')}</td><td>${c[1] > 0 ? price(Math.round((c[1] / c[0]) * 100) / 100) : '–'}</td><td>${euro(c[1])}</td><td>${c[2] > 0.5 ? euro(c[2]) : '–'}</td></tr>`;
        }
        rows += all[0] ? `<tr class="sum"><td>All</td><td>${all[0].toLocaleString('en')}</td><td>${price(Math.round((all[1] / all[0]) * 100) / 100)}</td><td>${euro(all[1])}</td><td>${all[2] > 0.5 ? euro(all[2]) : '–'}</td></tr>` : `<tr><td colspan="5">${tixDay === 'today' ? 'None yet today.' : 'None.'}</td></tr>`;
        setHtml($('tix'), rows);

        // the discounts: each with what it does as things stand, in a line
        const tk = manage.tickets;
        const p0 = eco.passPrice;
        const acc = (v: number) => eco.acceptance(v * (1 - eco.partOff));
        /** a share of the pass as it is today: on a day with something on it or off it, said so */
        const now = eco.priceToday;
        const today = (part: number): string => `${price(Math.round(now * part * 100) / 100)}${Math.abs(now - p0) > 0.005 ? ' today' : ''}`;
        const quiet = days.length - busyDays;
        const note: Record<string, string> = {};
        const idle: Record<string, boolean> = {};
        note.peak = manage.peak === 0 ? `The same price on the ${busyDays} busy days of this ${winter ? 'winter' : 'summer'}'s ${days.length}.` : `${price(p0 * (1 + PEAK[manage.peak]))} on ${busyDays} of ${days.length} days; about ${pc(1 - acc(p0 * (1 + PEAK[manage.peak] * PEAK_FELT)) / Math.max(0.01, acc(p0)))} in 100 stay away.`;
        note.weekday = tk.weekday === 0 ? `Full price on the ${quiet} quiet days.` : `${price(p0 * (1 - tk.weekday))} on the ${quiet} quiet days; about ${pc(acc(p0 * (1 - tk.weekday)) / Math.max(0.01, acc(p0)) - 1)} % more come.`;
        const kmAll = eco.pisteKm(false);
        const kmNow = eco.pisteKm(true);
        note.partOpen = !ski ? 'Nothing is skied today.' : kmAll - kmNow < 0.05 ? `All ${kmAll.toFixed(1)} km are open today.` : `${kmNow.toFixed(1)} of ${kmAll.toFixed(1)} km open: ${tk.partOpen === 0 ? `the pass stays ${price(eco.priceToday)}, and ${pc(share)} in 100 buy.` : `the pass is ${price(eco.priceToday)}, ${pc(eco.partOff)} % less.`}`;
        const half = HALF_DAY[manage.halfDay];
        note.half = half.price === 1 ? 'Full price all day: hardly anyone comes after midday.' : `${today(half.price)} from a quarter past twelve: ${half.late < 1 ? 'a few come for the afternoon' : half.late === 1 ? 'a steady trickle comes for the afternoon' : 'twice as many come for the afternoon, and the morning queue is shorter'}.`;
        const lit = resort.runs.some((r) => r.lights && r.lightsOn);
        const ev = EVENING_PULL[tk.evening] ?? 1;
        note.evening = !lit ? 'No run is floodlit: there is no evening to sell.' : tk.evening === 0 ? `Nobody pays again in the evening: about ${pc(ev - 1)} % more come than at half price, and a day is worth ${price(EVENING_IN_PASS)} more.` : `${price(Math.round(eco.eveningPrice * 100) / 100)}${Math.abs(eco.eveningPrice - p0 * tk.evening) > 0.005 ? ' today' : ''} from a quarter to six${ev === 1 ? '' : `: about ${pc(Math.abs(ev - 1))} % ${ev > 1 ? 'more' : 'fewer'} come than at half price`}.`;
        idle.evening = !lit;
        const nursery = ppl.nurseryGate.some(Boolean);
        const beg = BEGINNER[tk.beginner] ?? BEGINNER[0];
        note.beginner = !nursery ? 'Needs a carpet or a drag lift a walk from a way in.' : tk.beginner === 0 ? 'Not sold: beginners buy the day pass.' : `${today(tk.beginner)} for the carpets and drag lifts alone: ${pc(beg.draw)} % more beginners come, and ${Math.round(beg.take * 10)} in 10 of them buy it.`;
        idle.beginner = !nursery;
        const fill = (d: number) => Math.sqrt(Math.max(0.2, eco.bookers(p0 * (1 - d))));
        const slept = eco.lodged ? ` (${eco.lodged} last night)` : '';
        note.lodgers = tk.lodgers === 0 ? `Those who sleep here${slept} pay like anyone.` : `${today(1 - tk.lodgers)} for those who sleep here${slept}; the beds fill about ${pc(fill(tk.lodgers) / fill(0) - 1)} % better.`;
        note.ahead = tk.ahead === 0 ? 'Everyone buys at the till on the day.' : `${today(1 - tk.ahead)} for the ${pc(AHEAD_SHARE[tk.ahead] ?? 0)} in 100 who book: they come in most weather.`;
        const tr = resort.transport;
        note.rail = !tr.rail ? 'Not arranged with the railway (Running the resort).' : `${today(1 - tk.rail)}; the railway sends up to ${Math.round(TRANSPORT.rail.brings * (RAIL_COMES[tk.rail] ?? 1))} a day.`;
        note.coach = !tr.coaches ? 'No coaches arranged (Running the resort).' : `${today(1 - tk.coach)}; at weekends up to ${Math.round(TRANSPORT.coaches.brings * (COACH_COMES[tk.coach] ?? 1))} a day.`;
        idle.rail = !tr.rail;
        idle.coach = !tr.coaches;
        on('tk:peak', manage.peak);
        on('tk:half', manage.halfDay);
        for (const k of Object.keys(tk) as (keyof Tickets)[]) on(`tk:${k}`, tk[k]);
        for (const o of OPTS) {
          const row = root.querySelector(`[data-opt="${o.key}"]`) as HTMLElement;
          (row.querySelector('span') as HTMLElement).textContent = note[o.key] ?? '';
          row.toggleAttribute('data-idle', !!idle[o.key]);
        }

        // the season pass
        on('season', wantSeason);
        const sells = manage.sellsNow;
        const sold = manage.seasonIsSold ? manage.seasonSold : null;
        const sLine = (k: number) => `${SEASON[k].passes} day passes (€ ${manage.seasonPrice(k).toLocaleString('en')}${winter && clock.dayOfSeason > 1 ? ' for what is left of the winter' : ''})`;
        let sNote = '';
        if (sold) sNote = `${sold.holders} hold one this winter: about ${Math.round(sold.holders * HOLDER_DAYS[0])} of them on the mountain on a weekday, ${Math.round(sold.holders * HOLDER_DAYS[1])} at a weekend. `;
        if (wantSeason === 0) sNote += sold ? 'None will be sold next winter.' : 'Not sold. It is paid on the first morning of the winter: money in the bank before a chair has turned.';
        else if (sold) sNote += `Next winter's are sold on its first morning, at ${SEASON[wantSeason].passes} day passes.`;
        else sNote += `At ${sLine(wantSeason)} about ${manage.seasonTakers(wantSeason)} would buy one: ${euro(manage.seasonTakers(wantSeason) * manage.seasonPrice(wantSeason))} ${sells.season ? 'at once' : 'on the first morning of next winter'}.`;
        $('seasonnote').textContent = sNote;
        const sBtn = root.querySelector('[data-act="season"]') as HTMLButtonElement;
        sBtn.hidden = wantSeason === manage.season;
        sBtn.textContent = wantSeason === 0 ? 'Stop selling it' : sells.season ? `Sell them now · about ${euroShort(manage.seasonTakers(wantSeason) * manage.seasonPrice(wantSeason))}` : sold ? 'Set the price for next winter' : 'Offer it from next winter';

        // the locals
        on('locals', wantLocals ? 1 : 0);
        const lSold = manage.localsSold?.year === clock.year && winter ? manage.localsSold : null;
        const n = manage.localCount;
        $('localsnote').textContent = lSold
          ? `${lSold.n} of the valley hold one this winter: about ${Math.round(lSold.n * LOCAL_DAYS[0])} of them ski on a weekday, ${Math.round(lSold.n * LOCAL_DAYS[1])} at a weekend.${wantLocals ? '' : ' It will not be offered next winter.'}`
          : `For the ${n} people of the valley: ${euro(n * manage.localsPrice)} ${sells.locals ? 'at once' : 'on the first morning of next winter'}. They ski on weekdays, eat at the huts, and speak well of the resort.`;
        const lBtn = root.querySelector('[data-act="locals"]') as HTMLButtonElement;
        lBtn.hidden = wantLocals === manage.locals;
        lBtn.textContent = !wantLocals ? 'Stop offering it' : sells.locals ? `Offer it now · ${euroShort(n * manage.localsPrice)}` : 'Offer it from next winter';

      };

      /** What other people offer, what power costs, and the insurer. */
      const plan = () => {
        const days = seasonDays(clock.day);
        const winter = clock.winter;
        // what is on the table, and what is running
        const offers = manage.offers
          .map((o) => {
            const d = manage.describe(o);
            const left = o.lapses - clock.day;
            return `<div class="loan deal" data-new><b>${esc(d.title)}</b><em>${left <= 0 ? 'until tonight' : left === 1 ? 'until tomorrow night' : `until ${dayInfo(o.lapses).weekday} night`}</em>${d.lines.map((l) => `<span>${esc(l)}</span>`).join('')}<div><button data-deal="accept:${o.id}">Accept</button><button data-deal="decline:${o.id}">Decline</button></div></div>`;
          })
          .join('');
        const running = manage.contracts
          .map((c) => {
            const d = manage.describe(c);
            const fine = manage.cancelCost(c);
            return `<div class="loan deal"><b>${esc(d.title)}</b><em>running</em><span>${esc(manage.status(c))}</span><span>${esc(d.lines[c.kind === 'race' ? 1 : 0])}</span><div><button data-deal="cancel:${c.id}">${c.kind === 'race' ? `Call it off · ${euroShort(fine)}` : 'End it'}</button></div></div>`;
          })
          .join('');
        setHtml($('deals'), offers + running || '<p class="none">Nothing on the table. A tour operator asks where the resort has forty beds of its own to fill; a sponsor wants its name on a lift that carries 1,500 a day; a federation looks for a race course laid out on a run, and a weekend to hold the race on.</p>');

        // power
        const past = manage.powerPast(20);
        const lo = 0.6;
        const hi = 1.45;
        const y = (v: number) => (46 - ((v - lo) / (hi - lo)) * 46).toFixed(1);
        const x = (k: number) => (past.length > 1 ? (k / (past.length - 1)) * 200 : 200).toFixed(1);
        const trend = manage.powerTrend;
        const now = manage.power;
        const power = $('power');
        power.dataset.tone = now >= 1.15 ? 'warn' : now <= 0.9 ? 'good' : '';
        setHtml(
          power,
          `<svg viewBox="0 0 200 46" preserveAspectRatio="none" role="img" aria-label="The price of power over the last ${past.length} days"><line x1="0" x2="200" y1="${y(1)}" y2="${y(1)}"/><path d="${past.map((v, k) => `${k ? 'L' : 'M'}${x(k)} ${y(v)}`).join('')}"/></svg><div><b>${now.toFixed(2)}</b><small>${manage.isFixed ? 'fixed' : trend > 0 ? 'rising' : trend < 0 ? 'falling' : 'steady'}</small></div>`,
        );
        const last = eco.days[eco.days.length - 1];
        const bill = last ? (last.cost.lifts ?? 0) * 0.6 + (last.cost.snow ?? 0) * 0.7 + (last.cost.lights ?? 0) : 0;
        $('powernote').textContent = `What power costs against the usual price (the dashed line)${past.length > 1 ? `, over the last ${past.length} days` : ''}. It moves three fifths of what the lifts cost to run, most of the snowmaking and all of the floodlights${bill > 50 ? `: about ${euro(bill)} of yesterday's costs` : ''}; the roofs with solar panels earn by it too.${manage.isFixed ? ` Fixed with the supplier at ${manage.fixed!.index.toFixed(2)} until day ${manage.fixed!.until - days[0].day + 1 > days.length ? 'after the season ends' : manage.fixed!.until - days[0].day + 1} (${manage.fixed!.until - clock.day + 1} ${manage.fixed!.until - clock.day + 1 === 1 ? 'day' : 'days'} left); the market stands at ${manage.market.toFixed(2)}.` : ''}`;
        const fBtn = root.querySelector('[data-act="fix"]') as HTMLButtonElement;
        fBtn.disabled = manage.isFixed;
        fBtn.textContent = manage.isFixed ? 'Fixed' : `Fix at ${manage.fixOffer.toFixed(2)} for ${FIX_DAYS} days`;


        // the insurer
        const prem = manage.premium();
        const load = manage.load;
        $('insnote').textContent = `${euro(prem)} a day${winter ? '' : ' in summer, half the winter\'s'}: ${euro(manage.premiumBase * (winter ? 1 : 0.5))} for what there is to insure (lifts, houses, kilometres of run)${load >= 0.005 ? `, and ${Math.round(load * 100)} % on top for the accidents of the last weeks` : ', and nothing on top: no accidents lately'}. Someone fetched by sled counts ${CLAIMS.sled}, by helicopter ${CLAIMS.helicopter}, an avalanche that catches people ${CLAIMS.avalanche}, an incident on a lift ${CLAIMS.lift}; each adds 4 % and is half forgotten after a fortnight. Groomed runs, patrol huts, runs shut when the snow is thin and slopes blasted in time keep it down.`;

      };

      const update = () => {
        root.querySelectorAll<HTMLElement>('[data-seg="view"] button').forEach((b) => b.classList.toggle('on', b.dataset.v === view));
        (root.querySelector('[data-view="books"]') as HTMLElement).hidden = view !== 'books';
        (root.querySelector('[data-view="stats"]') as HTMLElement).hidden = view !== 'stats';
        (root.querySelector('[data-view="plan"]') as HTMLElement).hidden = view !== 'plan';
        (root.querySelector('[data-view="tickets"]') as HTMLElement).hidden = view !== 'tickets';
        // (an offer waiting is marked on the tab: it lapses in a day or two)
        (root.querySelector('[data-seg="view"] [data-v="plan"]') as HTMLElement).dataset.n = manage.offers.length ? String(manage.offers.length) : '';
        if (view === 'stats') return stats();
        if (view === 'plan') return plan();
        if (view === 'tickets') return tickets();
        const last = eco.days[eco.days.length - 1];
        const todayP = sumOf(eco.today.inc) - sumOf(eco.today.cost);
        const lastP = last ? sumOf(last.inc) - sumOf(last.cost) : 0;
        let loans = 0;
        for (const l of eco.loans) loans += l.principal;
        setHtml(
          $('top'),
          `<div><dt>In the bank</dt><dd data-tone="${eco.cash < 0 ? 'bad' : ''}">${euro(eco.cash)}</dd></div><div><dt>Loans</dt><dd>${euro(loans)}</dd></div><div><dt>Today so far</dt><dd data-tone="${todayP < 0 ? 'warn' : ''}">${euro(todayP)}</dd></div><div><dt>Yesterday</dt><dd data-tone="${lastP < 0 ? 'warn' : ''}">${last ? euro(lastP) : '–'}</dd></div>`,
        );
        const alert = $('alert');
        let warn = '';
        if (eco.sandbox) warn = 'Playing on without money worries: nothing is refused and the bank looks away.';
        else if (eco.watch > 0) warn = `Past the overdraft limit for ${eco.watch} ${eco.watch === 1 ? 'day' : 'days'}. Building is frozen, and after 8 days the bank steps in.`;
        else if (eco.cash < 0) warn = `Overdrawn: ${pct(OVERDRAFT_RATE)} a year on ${euro(-eco.cash)}. The limit is ${euro(eco.overdraftLimit)}.`;
        else if (eco.runway < 12) warn = `Losing money: at this rate the cash and the overdraft last about ${Math.max(1, Math.round(eco.runway))} days.`;
        alert.hidden = !warn;
        alert.textContent = warn;
        alert.dataset.tone = eco.sandbox ? '' : eco.watch > 0 ? 'bad' : 'warn';

        root.querySelectorAll<HTMLElement>('[data-seg="span"] button').forEach((b) => b.classList.toggle('on', b.dataset.v === span));
        const season = eco.days.filter((d) => d.day > clock.day - clock.dayOfYear);
        const book = span === 'today' ? eco.today : span === 'yesterday' ? (last ?? total([])) : span === 'week' ? total(eco.days.slice(-7)) : total([...season, eco.today]);
        const line = (name: string, v: number, cls = '') => `<tr class="${cls}"><td>${esc(name)}</td><td>${euro(v)}</td></tr>`;
        let rows = '';
        for (const [id, name] of INCOME_ROWS) if (book.inc[id]) rows += line(name, book.inc[id]);
        const inc = sumOf(book.inc);
        rows += line('Income', inc, 'sum');
        for (const [id, name] of COST_ROWS) if (book.cost[id]) rows += line(name, -book.cost[id]);
        const cost = sumOf(book.cost);
        rows += line('Running costs', -cost, 'sum');
        rows += line(inc - cost >= 0 ? 'Profit' : 'Loss', inc - cost, `result ${inc - cost < 0 ? 'neg' : ''}`);
        if (book.built) rows += line('Spent on building', -book.built, 'below');
        if (book.sold) rows += line('Sold off', book.sold, 'below');
        if (book.borrowed) rows += line('Borrowed', book.borrowed, 'below');
        if (book.repaid) rows += line('Loans repaid', -book.repaid, 'below');
        if (book.visitors) rows += `<tr class="below"><td>Visitors</td><td>${book.visitors.toLocaleString('en')}</td></tr>`;
        setHtml($('ledger'), rows);

        const credit = eco.credit;
        setHtml(
          $('bank'),
          `<div class="credit" data-r="${credit.rating}"><b>${credit.rating}</b><div><strong>Credit rating</strong><ul>${credit.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div></div><p class="note">Overdraft up to ${euro(eco.overdraftLimit)} at ${pct(OVERDRAFT_RATE)}. The bank will lend ${euro(eco.borrowRoom)} more in loans. Each winter's instalment falls due on the last night of the winter.</p>`,
        );
        setHtml(
          $('loans'),
          eco.loans
            .map((l) => {
              const due = l.bullet ? (l.years <= 1 ? l.principal : 0) : l.principal / Math.max(1, l.years);
              return `<div class="loan"><b>${esc(l.name)}</b><em>${euro(l.principal)}</em><span>${pct(l.rate)} · ${l.years} ${l.years === 1 ? 'winter' : 'winters'} left · ${due > 0 ? `${euro(due)} due this winter` : 'repaid at the end'}</span><div><button data-repay="${l.id}:part">Repay ${euroShort(Math.min(50_000, l.principal))}</button><button data-repay="${l.id}:all">All</button></div></div>`;
            })
            .join('') || '<p class="none">No loans</p>',
        );

        const room = eco.borrowRoom;
        amt.max = String(Math.max(50_000, room));
        if (amount > Math.max(50_000, room)) amount = Math.max(50_000, room);
        if (document.activeElement !== amt) amt.value = String(amount);
        $('amount').textContent = euroShort(amount);
        root.querySelectorAll<HTMLElement>('[data-seg="years"] button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === years));
        root.querySelectorAll<HTMLElement>('[data-seg="bullet"] button').forEach((b) => b.classList.toggle('on', (b.dataset.v === '1') === bullet));
        const offer = eco.offer(amount, years, bullet);
        $('offer').textContent = offer.ok
          ? bullet
            ? `${euro(amount)} at ${pct(offer.rate)}: ${euro(amount * offer.rate)} interest a year, and all of it back after ${years} winters.`
            : `${euro(amount)} at ${pct(offer.rate)}: ${euro(amount / years)} back each winter, plus ${euro(amount * offer.rate)} interest in the first year.`
          : offer.why;
        borrow.disabled = !offer.ok;
        borrow.textContent = offer.ok ? `Borrow ${euroShort(amount)}` : 'Borrow';
      };
      return update;
    },
  };
}

const SNOW_WORD = (s: number, groomed = true) => (s >= 0.85 ? (groomed ? 'fresh corduroy' : 'smooth, little skied') : s >= 0.6 ? 'good' : s >= 0.35 ? 'chopped up' : 'moguls');
/** How a run is groomed, as a word; and the same settings in the order a click steps through them. */
const GROOM_WORD = (r: Run): string => (!r.groom ? 'left alone' : r.groomAt >= 1 ? 'every night' : `under ${Math.round(r.groomAt * 100)}%`);
const GROOM_STEPS: [boolean, number][] = [...GROOM_MARKS.map((m) => [true, m] as [boolean, number]), [false, 1]];
const groomStep = (r: Run): number => (r.groom ? Math.max(0, GROOM_MARKS.indexOf(r.groomAt)) : GROOM_STEPS.length - 1);

/** Which part of "Running the resort" is up: kept from one visit to the next, and set by whoever sends the owner here. */
export type OpsView = 'cats' | 'ways' | 'village' | 'houses';
let opsView: OpsView = 'cats';
export function showOps(v: OpsView): void {
  opsView = v;
}

/**
 * The snowcats, how people get here, the village and the houses: four parts, one up at a time.
 * Over them, whichever is up: the four figures of the day and what wants the owner's eye.
 */
export function operationsPanel(session: Session, resort: Resort, hooks: { toast(text: string): void; selectRun(r: Run): void; selectBuilding(b: Building): void; showHouse?(h: House): void; lists?(view: 'state' | 'groom'): void }): HudPanel {
  return {
    title: 'Running the resort',
    build(root) {
      const eco = session.economy;
      root.innerHTML = `
        <dl class="figs four" data-s="head"></dl>
        <div class="rows needs" data-s="alerts"></div>
        <div class="seg small views" data-seg="opview"><button data-v="cats">Snowcats</button><button data-v="ways">Getting here</button><button data-v="village">Village</button><button data-v="houses">Houses</button></div>
        <div data-view="cats">
          <dl class="figs" data-s="cats"></dl>
          <div class="btns"><button class="btn" data-act="buycat">Buy one · ${euroShort(GROOMER_PRICE)}</button><button class="btn" data-act="sellcat">Sell one · ${euroShort(GROOMER_PRICE * 0.5)}</button></div>
          <div class="set-all"><span>All runs</span><div class="seg small" data-seg="groomall"><button data-v="0">nightly</button><button data-v="1">under 80%</button><button data-v="2">under 70%</button><button data-v="3">never</button></div></div>
          <button class="golink" data-lists="groom">Run by run: Open and shut › Grooming</button>
          <p class="note" data-s="catnote"></p>
        </div>
        <div data-view="ways" hidden>
          <div class="rows" data-s="ways"></div>
          <div class="set-all"><span>Ski buses</span><div class="stepper" data-step="buses"><button data-d="-1" aria-label="One ski bus fewer">−</button><output data-s="busn">1</output><button data-d="1" aria-label="One ski bus more">+</button></div><span data-s="buswait"></span></div>
          <div class="set-all"><span>Parking</span><div class="seg small" data-seg="fee">${PARKING_FEES.map((f, i) => `<button data-v="${i}">${f ? `€ ${f} a car` : 'free'}</button>`).join('')}</div></div>
          <p class="note" data-s="feenote"></p>
          <h3>Arrangements</h3>
          <div class="rows" data-s="arrange"></div>
          <h3>Advertising</h3>
          <div class="seg small" data-seg="ads">${MARKETING.map((m, i) => `<button data-v="${i}">${m.name}</button>`).join('')}</div>
          <p class="note" data-s="adnote"></p>
          <details class="how" data-fold="ops.ways"><summary>How this works</summary><p data-s="parknote"></p><p data-s="busnote"></p></details>
        </div>
        <div data-view="village" hidden>
          <h3>Yours</h3>
          <div class="rows" data-s="village"></div>
          <h3>The villagers' own</h3>
          <div class="rows" data-s="venues"></div>
          <h3>Trades in the old houses</h3>
          <div class="rows" data-s="trades"></div>
          <details class="how" data-fold="ops.village"><summary>How this works</summary><p data-s="vnote"></p><p data-s="tnote"></p></details>
        </div>
        <div data-view="houses" hidden>
          <div class="rows" data-s="houses"></div>
          <button class="golink" data-lists="state">Their switches: Open and shut ›</button>
        </div>`;
      folds(root);
      const $ = (name: string) => root.querySelector(`[data-s="${name}"]`) as HTMLElement;
      root.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        if (t.closest('[data-act="buycat"]')) {
          const no = eco.buyGroomer();
          hooks.toast(no || 'A new snowcat joins the fleet tonight');
        } else if (t.closest('[data-act="sellcat"]')) {
          if (eco.groomers > 0) {
            eco.sellGroomer();
            hooks.toast(`A snowcat sold for ${euroShort(GROOMER_PRICE * 0.5)}`);
          }
        }
        const tab = (t.closest('[data-seg="opview"] [data-v]') as HTMLElement | null)?.dataset.v ?? (t.closest('[data-tab]') as HTMLElement | null)?.dataset.tab;
        if (tab) opsView = tab as OpsView;
        const lists = (t.closest('[data-lists]') as HTMLElement | null)?.dataset.lists;
        if (lists) {
          hooks.lists?.(lists as 'state' | 'groom');
          return;
        }
        const ads = (t.closest('[data-seg="ads"] [data-v]') as HTMLElement | null)?.dataset.v;
        if (ads !== undefined) eco.marketing = Number(ads);
        const buses = (t.closest('[data-step="buses"] [data-d]') as HTMLElement | null)?.dataset.d;
        if (buses !== undefined) resort.setTransport({ buses: resort.transport.buses + Number(buses) });
        const fee = (t.closest('[data-seg="fee"] [data-v]') as HTMLElement | null)?.dataset.v;
        if (fee !== undefined) resort.setTransport({ fee: Number(fee) });
        const arr = (t.closest('[data-arr]') as HTMLElement | null)?.dataset.arr as keyof Transport | undefined;
        if (arr && typeof resort.transport[arr] === 'boolean') resort.setTransport({ [arr]: !resort.transport[arr] });
        const groom = (t.closest('[data-groom]') as HTMLElement | null)?.dataset.groom;
        if (groom) {
          // each click steps on: every night, under 80 %, under 70 %, left alone
          const r = resort.runs.find((x) => x.id === Number(groom));
          if (r) {
            const [on, at] = GROOM_STEPS[(groomStep(r) + 1) % GROOM_STEPS.length];
            resort.setRunGroom(r.id, on, at);
          }
        }
        const all = (t.closest('[data-seg="groomall"] [data-v]') as HTMLElement | null)?.dataset.v;
        if (all !== undefined) {
          const [on, at] = GROOM_STEPS[Number(all)];
          for (const r of resort.runs) resort.setRunGroom(r.id, on, at);
        }
        const run = (t.closest('[data-run]') as HTMLElement | null)?.dataset.run;
        if (run && !groom) {
          const r = resort.runs.find((x) => x.id === Number(run));
          if (r) hooks.selectRun(r);
        }
        const shop = (t.closest('[data-shop]') as HTMLElement | null)?.dataset.shop as 'rental' | 'school' | undefined;
        if (shop && !eco[shop]) {
          const no = eco.open(shop);
          hooks.toast(no || (shop === 'rental' ? 'The ski rental opens in the village' : 'The ski school opens in the village'));
        } else if (shop === 'rental') eco.rentalOpen = !eco.rentalOpen;
        else if (shop === 'school') eco.schoolOpen = !eco.schoolOpen;
        const house = (t.closest('[data-house]') as HTMLElement | null)?.dataset.house;
        if (house) {
          const b = resort.buildings.find((x) => x.id === Number(house));
          if (b) hooks.selectBuilding(b);
        }
        const trade = (t.closest('[data-trade]') as HTMLElement | null)?.dataset.trade;
        if (trade) {
          const h = resort.world.houses[Number(trade)];
          const note = session.village.tradeNote(Number(trade));
          if (h) hooks.showHouse?.(h);
          if (note) hooks.toast(note);
        }
        update();
      });

      const update = () => {
        const plan = session.grooming.plan();
        const short = plan.wanted - plan.capacity;
        setHtml(
          $('cats'),
          `<div><dt>Machines</dt><dd>${eco.groomers}</dd></div><div><dt>Can groom a night</dt><dd>${Math.round(eco.groomers * GROOMER_AREA)} ha</dd></div><div><dt>To groom tonight</dt><dd data-tone="${short > 0.5 ? 'warn' : ''}">${plan.wanted.toFixed(1)} ha</dd></div>${plan.travel > 0.05 ? `<div><dt>Of that, driving</dt><dd data-tone="warn">${plan.travel.toFixed(1)} ha</dd></div>` : ''}<div><dt>Tonight's cost</dt><dd>${euro(plan.cost)}</dd></div>`,
        );
        (root.querySelector('[data-act="sellcat"]') as HTMLButtonElement).disabled = eco.groomers <= 0;
        $('catnote').textContent =
          short > 0.5
            ? `The fleet is ${short.toFixed(1)} hectares short: the hardest runs on the list are left half done. Buy a machine or leave some runs alone.`
            : plan.travel > 1
              ? `The machines spend the worth of ${plan.travel.toFixed(1)} hectares a night driving to runs more than a kilometre from the village. A snowcat garage beside those runs (house tool, Service) saves it.`
              : `Each machine out costs ${euro(DRIVER_NIGHT)} a night for its driver and ${euro(FUEL_PER_HA)} a hectare in fuel; steep runs take longer. Easy runs are done first. Click a run's setting to step it on: every night, only once its surface has worn under 80% or 70% (or fresh snow lies on it), or left alone. A run left alone costs nothing: experts like the bumps, and the powder after a snowfall.`;
        const shop = (id: 'rental' | 'school', name: string, price: number, about: string, running: string) => {
          const open = id === 'rental' ? eco.rentalOpen : eco.schoolOpen;
          const winter = eco.skiing;
          // (owned: a switch; on a day when nothing is skied it is shut whatever the switch says)
          const state = !eco[id] ? about : !winter ? `Nothing is skied today: no skis out, no lessons, no wages. ${paidLine(eco, id === 'rental' ? RENTAL_ID : SCHOOL_ID)}` : !open ? `Shut by you: it takes nothing and costs nothing. ${paidLine(eco, id === 'rental' ? RENTAL_ID : SCHOOL_ID)}` : `${running} · ${paidLine(eco, id === 'rental' ? RENTAL_ID : SCHOOL_ID)}`;
          return `<div class="row" data-tone=""><b>${name}</b><span>${state}</span>${eco[id] ? `<button class="tog${open && winter ? ' on' : ''}" data-shop="${id}" title="Shut it for a while, or open it again">${!winter ? (open ? 'idle' : 'shut') : open ? 'open' : 'shut'}</button>` : `<button class="tog" data-shop="${id}">Open · ${euroShort(price)}</button>`}</div>`;
        };
        setHtml(
          $('village'),
          shop('rental', 'Ski rental', RENTAL_PRICE, 'About three visitors in ten hire their skis: € 16 each, most of it profit.', `Today ${euro(eco.today.inc.rental ?? 0)}`) +
            shop('school', 'Ski school', SCHOOL_PRICE, 'Lessons for beginners: they pay € 28, enjoy the day more and cope better with runs above their level.', `Today ${euro(eco.today.inc.school ?? 0)}`),
        );
        root.querySelectorAll<HTMLElement>('[data-seg="ads"] button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === eco.marketing));
        const m = MARKETING[eco.marketing];
        $('adnote').textContent = m.perDay ? `${euro(m.perDay)} a day brings about ${Math.round((m.pull - 1) * 100)}% more people to the ticket office. Worth it only if the lifts can carry them.` : 'No advertising: people come by word of mouth alone.';
        // what the villagers have built beside the resort, and what they are waiting for
        const vil = session.village;
        const own = vil.venues;
        setHtml(
          $('venues'),
          own
            .map((b) => {
              const t = BUILDING_TYPES[b.kind];
              const night = eco.nights.get(b.id);
              const state =
                (b.site ?? 0) > 0
                  ? `being built · opens in ${b.site} day${b.site === 1 ? '' : 's'}`
                  : !b.open
                    ? 'shuttered: too few visitors'
                    : t.role === 'beds'
                      ? night
                        ? `${night.n} of ${t.places} beds last night`
                        : 'opens tonight'
                      : servesGuests(t)
                        ? `${session.people.eating.get(b.id) ?? 0} of ${seatsOf(b)} seats taken`
                        : 'hires out skis';
              return `<button data-house="${b.id}" data-tone="${b.open || (b.site ?? 0) > 0 ? '' : 'warn'}"><b>${esc(b.name)}</b><span>${esc(t.short)} · ${state}</span><em>${esc(b.family ?? '')}</em></button>`;
            })
            .join('') || '<p class="none">None yet: they build when enough visitors pass their doors</p>',
        );
        const trade = Math.round(vil.trade / 10) * 10;
        // how well each car park is joined to the village: it is on the people who pass their doors that the villagers build
        const linkNote = (): string => {
          const net = session.people.net;
          if (resort.world.arrival !== 'village') {
            const up = hamletLink(net);
            return up > 0 ? `The way up to the village on the mountain is ${up >= 1 ? 'quick' : up >= 0.75 ? 'fair' : 'slow'}: ${Math.round(up * 100)} in a hundred visitors count as trade up there, and the quicker the lifts bring people to the square, the more come to see it. ` : '';
          }
          const links = villageLinks(net);
          return session.people.ways
            .map((w, gi) => {
              if (gi === 0) return '';
              const l = links[gi] ?? 0;
              return l >= 1
                ? `${w.name} is a walk from the village: everyone who parks there passes the villagers' doors. `
                : l > 0
                  ? `${w.name} is joined to the village by the ski bus: about ${Math.round(l * 100)} in a hundred who park there count as trade for the villagers${l < 0.85 ? ' (more buses, more of them)' : ''}. `
                  : `Nobody who parks at ${w.name} sees the village: a ski bus would bring them past the villagers' doors. `;
            })
            .join('');
        };
        const waits = (['valley', 'hamlet'] as const).map((place) => ({ place, next: vil.next(place) })).filter((x) => x.next);
        const waiting = waits
          .map((x) => `${x.place === 'hamlet' ? 'Up in the village on the mountain' : 'In the village'}, the next family waits for about ${x.next!.at.toLocaleString('en')} visitors a day before it opens ${VENUE_WORD[x.next!.kind] ?? 'a house'}.`)
          .join(' ');
        $('vnote').textContent =
          (own.length
            ? `Families who built on their own money. Their beds send you skiers who need no parking (${eco.villageBeds} last night); their tills took ${euro(eco.villageTookYesterday)} yesterday, which is theirs. `
            : 'When enough visitors come, villagers open businesses of their own beside yours: guesthouses, a snack bar, a sports shop. They cost you nothing, and their guests ski with your pass. ') +
          (vil.recent.length >= 3 ? `The last winter days brought ${trade.toLocaleString('en')} visitors a day past their doors. ` : '') +
          linkNote() +
          (waiting || (resort.world.hamlet && !hamletReached(resort) ? 'Nobody builds up in the village on the mountain until a lift brings people there.' : ''));
        // the trades taken up in the old houses, what each does for the resort, and what the next one waits for
        const winterNow = session.clock.winter;
        setHtml(
          $('trades'),
          vil.trades
            .map((tr) => {
              const ty = TRADES[tr.kind];
              const state = !tr.open ? 'shut: too few visitors' : !tradeInSeason(tr.kind, winterNow) ? `closed until ${winterNow ? 'summer' : 'winter'}` : ty.short;
              return `<button data-trade="${tr.house}" data-tone="${tr.open ? '' : 'warn'}"><b>${esc(tr.name)}</b><span>${esc(ty.name)} · ${esc(state)}</span><em>${esc(tr.family)}</em></button>`;
            })
            .join('') || '<p class="none">None yet</p>',
        );
        const nextTrade = vil.nextTrade(session.character());
        const opened = vil.trades.filter((tr) => tr.open).length;
        $('tnote').textContent =
          (vil.trades.length
            ? `${opened === vil.trades.length ? (opened === 1 ? 'One family has' : `${opened} families have`) : `${opened} of ${vil.trades.length} families have`} a trade going in the house they have always lived in. They pay their own way; what each does for you is in its row. `
            : 'As visitors come, families in the old houses take up a trade under their own roof: a bakery, a doctor, mountain guides, a cinema. What they choose follows the resort you build: gentle runs bring a children’s club, steep ones the guides, many beds a grocer, summer paths a campsite. ') +
          (nextTrade
            ? `The next waits for about ${nextTrade.at.toLocaleString('en')} visitors a day: ${TRADES[nextTrade.kind].word} ${vil.whereWords(nextTrade.house)}.`
            : vil.trades.length
              ? 'Nobody else has a trade in mind for now.'
              : resort.world.hamlet && !hamletReached(resort)
                ? ' Nobody starts one up in the village on the mountain until a lift brings people there.'
                : '');
        // the ways in: who parked and arrived where, and whether each leads anywhere
        const ppl = session.people;
        const tr = resort.transport;
        const shared = tr.fullFree ? PER_CAR_SHARED / PER_CAR : 1;
        const n0 = (v: number) => Math.round(v).toLocaleString('en');
        const line = ppl.busLine;
        const mins = (sec: number) => (sec < 90 ? `${Math.round(sec / 10) * 10} seconds` : `${Math.round(sec / 60)} minutes`);
        setHtml(
          $('ways'),
          ppl.ways
            .map((w, gi) => {
              const leads = ppl.gateLeads(gi);
              const places = Math.round(w.places * shared);
              const cars = ppl.gateCars[gi] ?? 0;
              const came = ppl.gateCame[gi] ?? 0;
              const onLine = !!line && line.stops.some((st) => st.way === gi);
              const state = !w.places
                ? 'no car park yet: nobody can get here'
                : !leads
                  ? gi === 0
                    ? 'nothing to ski from here yet'
                    : `leads nowhere: no lift within a walk of it${onLine ? '' : ', and no ski bus'}. Its places stand empty`
                  : `${n0(cars)} of ${n0(places)} places taken${onLine ? ' · ski bus stops here' : ''}`;
              const body = `<b>${esc(w.name)}</b><span>${state}</span><em>${n0(came)} arrived</em>`;
              return w.building ? `<button data-house="${w.building.id}" data-tone="${leads ? (cars >= places ? 'warn' : '') : 'warn'}">${body}</button>` : `<div class="row" data-tone="${cars >= places ? 'warn' : ''}">${body}</div>`;
            })
            .join(''),
        );
        const t = ppl.today;
        const turned = Math.round(t.turned ?? 0);
        const free = ppl.carFree.bus + ppl.carFree.rail + ppl.carFree.coach;
        $('parknote').textContent =
          `Every open car park is a way in of its own: people who leave the car there start and end the day there, on the lifts within a walk of it. ${
            turned > 0 ? `${n0(turned)} drove on today because every place was taken. ` : ''
          }${tr.parkRide ? `The field down the valley takes the cars of ${n0(TRANSPORT.parkRide.places * shared)} more once the car parks are full${ppl.fieldCars ? ` (${n0(ppl.fieldCars)} today)` : ''}. ` : ''}${free >= 1 ? `About ${n0(free)} a day come without a car. ` : ''}People who sleep here need no place.`;
        $('busn').textContent = String(tr.buses);
        root.querySelectorAll<HTMLButtonElement>('[data-step="buses"] button').forEach((b) => (b.disabled = b.dataset.d === '-1' ? tr.buses <= 0 : tr.buses >= BUS_MOST));
        $('buswait').textContent = line ? `one about every ${mins(line.wait * 2)}` : '';
        root.querySelectorAll<HTMLElement>('[data-seg="fee"] button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === tr.fee));
        const busCost = euro(TRANSPORT.bus.perDay);
        $('busnote').textContent = line
          ? `${line.buses === 1 ? 'One bus' : `${line.buses} buses`} on ${(line.length / 1000).toFixed(1)} km of valley road, ${line.stops.length} stops: one comes by about every ${mins(line.wait * 2)}, and takes ${TRANSPORT.bus.seats}. ${busCost} a day each on days the lifts run, up to ${BUS_MOST} of them. ${ppl.busRides ? `${n0(ppl.busRides)} rides today` : ppl.busRidesYesterday ? `${n0(ppl.busRidesYesterday)} rides yesterday` : 'Nobody has needed it yet'}.`
          : !tr.buses
            ? `No ski bus: each way in is a resort of its own, and whoever parks at one skis there. A bus along the valley road joins them (${busCost} a day each).`
            : ppl.ways.length < 2
              ? `Nothing for it to join yet: the bus runs between the village and the car parks you build by the valley road, and costs nothing until then.`
              : `The bus needs two stops by the valley road. It costs nothing until it has them.`;
        const fee = PARKING_FEES[tr.fee];
        $('feenote').textContent = fee
          ? `${euro(fee)} a car, about ${euro(fee / PER_CAR)} a head: ${euro(eco.today.inc.parking ?? 0)} so far today. About ${Math.round((1 - ppl.carPull) * 100)} in a hundred who would have driven up stay away${fee >= 8 ? ', and those who pay grumble' : ''}.`
          : 'Parking is free. A fee is money for nothing on a full day and a reason to stay away on a quiet one.';
        const arrange: [keyof Transport, string, string][] = [
          ['fullFree', 'Full cars park free', `Four to a car pay nothing. People share: about a fifth more of them fit the same places, and the fee keeps fewer away.`],
          ['valleyBus', 'Bus from the valley towns', `${euro(TRANSPORT.valleyBus.perDay)} a day. Up to ${TRANSPORT.valleyBus.brings} people a day who need no parking place, some of them people a parking fee would have kept at home.`],
          ['rail', 'Train ticket and pass in one', `Costs nothing to run: the railway sells it. Up to ${TRANSPORT.rail.brings} more a day who need no place; what they pay less for the pass is set under Money, Tickets.`],
          ['coaches', 'Coaches at the weekend', `Tour operators send parties on Saturdays and Sundays: up to ${TRANSPORT.coaches.brings} people, all of them at the lifts at nine; their rate is set under Money, Tickets.`],
          ['parkRide', 'Park and ride down the valley', `${euro(TRANSPORT.parkRide.perDay)} a day for a rented field off the map and its shuttle: room for the cars of ${TRANSPORT.parkRide.places} more.`],
        ];
        setHtml(
          $('arrange'),
          arrange.map(([id, name, about]) => `<div class="row" data-tone=""><b>${name}</b><span>${about}</span><button class="tog${tr[id] ? ' on' : ''}" data-arr="${id}">${tr[id] ? 'on' : 'off'}</button></div>`).join(''),
        );
        setHtml(
          $('houses'),
          resort.buildings
            .filter((b) => !b.owner)
            .map((b) => {
              const t = BUILDING_TYPES[b.kind];
              const food = servesGuests(t);
              const sold = eco.sales.get(b.id);
              const night = eco.nights.get(b.id);
              const came = eco.visits.get(b.id);
              const now = session.people.eating.get(b.id) ?? 0;
              const state = !b.open
                ? 'closed'
                : food
                  ? `${now} of ${seatsOf(b)} seats taken`
                  : t.role === 'beds'
                    ? night
                      ? `${night.n} of ${t.places} beds last night`
                      : 'opens tonight'
                    : t.role === 'fun'
                      ? came
                        ? `${came.n} visitors yesterday`
                        : 'nobody yesterday'
                      : 'at work';
              const take = food ? (sold ? euro(sold.income) : '€ 0') : t.role === 'beds' ? (night ? euro(night.income) : '–') : t.role === 'fun' ? (came ? euro(came.income) : '€ 0') : '–';
              return `<button data-house="${b.id}" data-tone="${b.open ? '' : 'warn'}"><b>${esc(b.name)}</b><span>${esc(t.short)} · ${state}</span><em>${take}</em></button>`;
            })
            .join('') || '<p class="none">None yet. Build one with the house tool on the left: people get hungry around midday.</p>',
        );
        // over the four parts: the day's figures, and what wants the owner's eye with the part it is in
        const lots = ppl.ways.map((w, gi) => ({ w, gi })).filter((x) => x.w.places > 0);
        const taken = lots.reduce((n, x) => n + (ppl.gateCars[x.gi] ?? 0), 0);
        const places = lots.reduce((n, x) => n + Math.round(x.w.places * shared), 0);
        const mine = resort.buildings.filter((b) => !b.owner && b.kind !== 'parking');
        const nowhere = lots.filter((x) => !ppl.gateLeads(x.gi));
        const shuttered = own.filter((b) => !b.open && !((b.site ?? 0) > 0)).length;
        setHtml(
          $('head'),
          `<div><dt>Snowcats</dt><dd data-tone="${short > 0.5 ? 'warn' : ''}">${eco.groomers}<small>${plan.wanted.toFixed(0)} of ${Math.round(eco.groomers * GROOMER_AREA)} ha due</small></dd></div>
           <div><dt>Parked</dt><dd data-tone="${turned > 0 ? 'warn' : ''}">${n0(taken)}<small>of ${n0(places)} places</small></dd></div>
           <div><dt>Ski buses</dt><dd>${tr.buses}<small>${line ? `every ${mins(line.wait * 2)}` : 'no line yet'}</small></dd></div>
           <div><dt>Houses</dt><dd>${mine.filter((b) => b.open).length}<small>of ${mine.length} open</small></dd></div>`,
        );
        const alert = (to: OpsView, name: string, text: string): string => `<button data-tab="${to}" data-tone="warn"><b>${esc(name)}</b><span>${esc(text)}</span><em>›</em></button>`;
        setHtml(
          $('alerts'),
          (short > 0.5 ? alert('cats', 'Snowcats', `${short.toFixed(1)} ha short tonight: the hardest runs are left half done`) : '') +
            (turned > 0 ? alert('ways', 'Car parks full', `${n0(turned)} drove on today because every place was taken`) : '') +
            nowhere.map((x) => alert('ways', x.w.name, 'leads nowhere: no lift within a walk of it, so its places stand empty')).join('') +
            (shuttered ? alert('village', 'The villagers', `${shuttered} ${shuttered === 1 ? 'house is' : 'houses are'} shuttered: too few visitors came`) : ''),
        );
        root.querySelectorAll<HTMLElement>('[data-seg="opview"] button').forEach((b) => b.classList.toggle('on', b.dataset.v === opsView));
        root.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== opsView));
      };
      return update;
    },
  };
}

/** Colour for the money chip. */
export const cashTone = (cash: number, limit: number): Tone => (cash < -limit * 0.6 ? 'bad' : cash < 0 ? 'warn' : '');
