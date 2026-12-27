import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, Building, BuildingKind, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { onSnow } from '../../src/sim/liftTypes';
import { WINTER_DAYS, YEAR_DAYS } from '../../src/sim/clock';
import { CLAIM_LOAD, FIX_DAYS, HALF_DAY, LOCALS_PRICE, PEAK, SEASON, dayInfo, energyIndex, seasonDays, sponsorName } from '../../src/sim/management';

// Money and management beyond bricks: the calendar, the passes, power, the insurer, contracts.
//   - the calendar: weekdays, weekends and holiday weeks, and who comes on which
//   - a surcharge at the peaks, the afternoon ticket, the season pass, the locals' pass
//   - what power costs from week to week, and fixing it
//   - the premium, and what a bad month does to it
//   - a tour operator, a sponsor and a race: offered when there is something to offer for,
//     paid while the resort keeps its side, ended when it does not
//   - all of it saved and loaded
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const note = (text: string) => console.log(`     ${text}`);
const money = (v: number) => `€ ${Math.round(v).toLocaleString('en')}`;

const fresh = () => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  const news: string[] = [];
  s.news = ((text: string) => news.push(text)) as typeof s.news;
  return { resort, s, news };
};
const play = (s: Session, n: number): void => {
  let d = 0;
  while (d < n) if (s.step(1).newDay) d++;
};
/** play until the clock shows this hour of the present day */
const until = (s: Session, hour: number): void => {
  while (s.clock.hour < hour) s.step(1);
};
const put = (resort: Resort, kind: BuildingKind, cx: number, cz: number, reach = 900): Building | null => {
  for (let r = 0; r <= reach; r += 30) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / 30));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const p = resort.planBuilding(kind, cx + Math.cos(a) * r, cz + Math.sin(a) * r);
      if (!p.issues.length) return resort.addBuilding(p);
    }
  }
  return null;
};
const sum = (s: Session, row: string, from = 0): number => s.economy.days.slice(from).reduce((a, d) => a + (d.inc[row] ?? 0), 0);
const cost = (s: Session, row: string, from = 0): number => s.economy.days.slice(from).reduce((a, d) => a + (d.cost[row] ?? 0), 0);

if (!fresh().resort.runs.length) {
  console.log('This mountain starts with nothing built; the management side is checked on the mountains that begin with a resort.');
  process.exit(0);
}

console.log('— the calendar —');
{
  const days = seasonDays(1);
  note(days.map((d) => `${d.day}${d.kind === 'weekday' ? '' : d.kind === 'weekend' ? 'w' : d.kind === 'holiday' ? 'h' : 'H'}`).join(' ') + '   (w weekend, h holiday week, H both)');
  const mean = days.reduce((a, d) => a + d.visitors, 0) / days.length;
  say(days.length === WINTER_DAYS && days.some((d) => d.kind === 'peak') && Math.abs(mean - 1) < 0.04, `a winter of ${days.length} days: ${days.filter((d) => d.weekend).length} at weekends, ${days.filter((d) => d.holiday).length} in holiday weeks, ${days.filter((d) => d.kind === 'peak').length} both; on average ${mean.toFixed(3)} of an even calendar`);
  const summer = seasonDays(WINTER_DAYS + 1);
  const meanS = summer.reduce((a, d) => a + d.visitors, 0) / summer.length;
  say(summer.length === YEAR_DAYS - WINTER_DAYS && Math.abs(meanS - 1) < 0.06, `the ${summer.length} days from May to November: ${summer.filter((d) => d.weekend).length} at weekends, ${summer.filter((d) => d.holiday).length} in the summer holidays; on average ${meanS.toFixed(3)}`);
  say(dayInfo(1).weekday === 'Monday' && dayInfo(7).weekday === 'Sunday' && dayInfo(YEAR_DAYS + 1).weekday === 'Saturday', 'the week runs on through the years: the second winter opens on a Saturday');
}

console.log('\n— a winter as it comes: who comes on which day —');
const base = fresh();
{
  const { s } = base;
  play(s, WINTER_DAYS);
  const by: Record<string, { n: number; v: number }> = {};
  for (const d of s.economy.days) {
    const k = dayInfo(d.day).kind;
    (by[k] ??= { n: 0, v: 0 }).n++;
    by[k].v += d.visitors;
  }
  const avg = (k: string) => (by[k] ? by[k].v / by[k].n : 0);
  note(Object.keys(by).map((k) => `${k} ${Math.round(avg(k))} a day (${by[k].n} days)`).join(', '));
  // (the weather decides a single day; over the winter the busy days carry it)
  const busy = s.economy.days.filter((d) => dayInfo(d.day).kind !== 'weekday');
  const busyAvg = busy.reduce((a, d) => a + d.visitors, 0) / busy.length;
  say(busyAvg > avg('weekday') * 1.08, `a weekend or holiday day brings ${Math.round((busyAvg / avg('weekday') - 1) * 100)} % more than a weekday as the weather fell (the calendar alone: ${Math.round((busy.reduce((a, d) => a + dayInfo(d.day).visitors, 0) / busy.length / 0.8 - 1) * 100)} %)`);
  note(`the winter: ${s.economy.days.reduce((a, d) => a + d.visitors, 0)} visitors, passes ${money(sum(s, 'passes'))}, insurance ${money(cost(s, 'insurance'))}, lifts ${money(cost(s, 'lifts'))}`);
}

console.log('\n— a surcharge at the peaks —');
{
  const { s } = fresh();
  s.manage.peak = 2;
  s.manage.apply();
  play(s, WINTER_DAYS);
  const peakDays = (x: Session) => x.economy.days.filter((d) => dayInfo(d.day).kind !== 'weekday');
  const inc = (ds: typeof s.economy.days) => ds.reduce((a, d) => a + (d.inc.passes ?? 0), 0);
  const vis = (ds: typeof s.economy.days) => ds.reduce((a, d) => a + d.visitors, 0);
  const a = { inc: inc(peakDays(base.s)), vis: vis(peakDays(base.s)) };
  const b = { inc: inc(peakDays(s)), vis: vis(peakDays(s)) };
  note(`on the ${peakDays(s).length} busy days: ${a.vis} visitors and ${money(a.inc)} in passes without; ${b.vis} and ${money(b.inc)} at +${Math.round(PEAK[2] * 100)} %`);
  say(b.vis < a.vis * 0.96 && b.vis > a.vis * 0.7 && b.inc / b.vis > (a.inc / a.vis) * 1.1, `fewer come (${Math.round((b.vis / a.vis - 1) * 100)} %) and each pays more (${money(a.inc / a.vis)} → ${money(b.inc / b.vis)} a head)`);
  note(`the whole winter: passes ${money(sum(base.s, 'passes'))} → ${money(sum(s, 'passes'))}`);
}

console.log('\n— the afternoon ticket —');
{
  const rows: { name: string; visitors: number; late: number; passes: number }[] = [];
  for (let k = 0; k < HALF_DAY.length; k++) {
    const { s } = fresh();
    s.manage.halfDay = k;
    s.manage.apply();
    let late = 0;
    const was = s.people.onArrive;
    s.people.onArrive = (g) => {
      if (s.clock.hour > 12.25 && !g.evening) late++;
      was?.(g);
    };
    play(s, 6);
    rows.push({ name: HALF_DAY[k].name, visitors: s.economy.days.reduce((a, d) => a + d.visitors, 0), late, passes: sum(s, 'passes') });
  }
  for (const r of rows) note(`${r.name}: ${r.visitors} visitors in six days, ${r.late} of them after a quarter past twelve, passes ${money(r.passes)}`);
  const at = (price: number) => rows[HALF_DAY.findIndex((h) => h.price === price)];
  say(at(1).late < at(0.65).late * 0.7 && at(0.5).late > at(0.65).late * 1.6, 'with none the afternoon is all but empty; at half price it is busy');
  say(at(0.8).late > at(1).late && at(0.8).late < at(0.65).late, `at 80 % it lies between: ${at(0.8).late} against ${at(1).late} and ${at(0.65).late}`);
  say(at(1).passes / at(1).visitors > (at(0.5).passes / at(0.5).visitors) * 1.04, `at half price the pass brings ${money(at(0.5).passes / at(0.5).visitors)} a head, with none ${money(at(1).passes / at(1).visitors)}`);
}

console.log('\n— the season pass and the locals’ pass —');
{
  const base20 = { visitors: base.s.economy.days.reduce((a, d) => a + d.visitors, 0), passes: sum(base.s, 'passes') };
  for (let level = 1; level < SEASON.length; level++) {
    const { s, news } = fresh();
    until(s, 8);
    s.manage.setSeason(level);
    const sold = s.manage.seasonSold;
    const up = s.economy.today.inc.season ?? 0;
    until(s, 11);
    const free = s.people.passFree;
    const extra = s.people.regulars;
    play(s, WINTER_DAYS);
    const visitors = s.economy.days.reduce((a, d) => a + d.visitors, 0);
    const took = sum(s, 'passes') + sum(s, 'season');
    note(`at ${SEASON[level].passes} day passes: ${sold?.holders ?? 0} holders, ${money(up)} on the first morning; the winter ${visitors} visitors (${base20.visitors} without), passes and season passes ${money(took)} (${money(base20.passes)})`);
    if (level === 1) {
      say(!!sold && sold.holders > 20 && up > 5000 && /season passes sold/.test(news.join('|')), 'sold on the day it is first offered, and said');
      say(free > 20 && extra > free * 0.4 && extra < free * 0.6, `on a weekday ${Math.round(free)} of them come and pay nothing at the till; ${Math.round(extra)} would not have come without the pass`);
      s.manage.setSeason(3);
      say(s.manage.seasonSold?.level === 1, 'a new price counts from next winter: this winter\'s are sold');
      play(s, YEAR_DAYS - WINTER_DAYS);
      const before = s.economy.cash;
      until(s, 8);
      say(s.manage.seasonSold?.year === 2 && s.manage.seasonSold.level === 3 && s.economy.cash > before, `the second winter's are sold on its first morning: ${s.manage.seasonSold?.holders} at the dearer price`);
    }
  }
  const { s, news } = fresh();
  until(s, 8);
  s.manage.setLocals(true);
  const n = s.manage.localsSold?.n ?? 0;
  const up = s.economy.today.inc.season ?? 0;
  play(s, 5);
  say(n > 30 && Math.abs(up - n * LOCALS_PRICE) < 1 && /locals’ pass/.test(news.join('|')), `the locals' pass: ${n} of the valley's people at ${money(LOCALS_PRICE)}, ${money(up)} in all`);
}

console.log('\n— what power costs —');
{
  for (const sd of [seed, seed + 1, seed + 5]) {
    let lo = 9;
    let hi = 0;
    let mean = 0;
    let jump = 0;
    const n = YEAR_DAYS * 4;
    for (let d = 1; d <= n; d++) {
      const v = energyIndex(sd, d);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      mean += v / n;
      if (d > 1) jump = Math.max(jump, Math.abs(v - energyIndex(sd, d - 1)));
    }
    if (sd === seed) say(lo >= 0.55 && hi <= 1.45 && Math.abs(mean - 1) < 0.1 && jump < 0.2, `mountain ${sd}, four years: between ${lo.toFixed(2)} and ${hi.toFixed(2)} of the usual price, ${mean.toFixed(2)} on average, never more than ${jump.toFixed(2)} from one day to the next`);
    else note(`mountain ${sd}: ${lo.toFixed(2)} to ${hi.toFixed(2)}, ${mean.toFixed(2)} on average`);
  }
  say(energyIndex(seed, 1) > 0.95 && energyIndex(seed, 1) < 1.05, `a new resort begins near the usual price (${energyIndex(seed, 1).toFixed(2)} on the first day)`);
  note(`this mountain's first winter: ${seasonDays(1).map((d) => energyIndex(seed, d.day).toFixed(2)).join(' ')}`);
  const { s } = fresh();
  play(s, 3);
  const offer = s.manage.fixOffer;
  s.manage.fixPower();
  say(s.manage.isFixed && s.economy.power === offer, `fixed on day 4 at ${offer.toFixed(2)} (the market's ${s.manage.market.toFixed(2)} and a twentieth on top) for ${FIX_DAYS} days`);
  play(s, FIX_DAYS - 1);
  say(s.manage.isFixed && s.economy.power === offer, 'it holds on its last day');
  play(s, 1);
  say(!s.manage.isFixed && s.economy.power === s.manage.market, 'and is the market\'s again the day after');
  // the same day's lifts at a dear and a cheap price
  const run = (index: number): number => {
    const t = fresh();
    t.s.manage.fixed = { index, until: 99 };
    t.s.manage.apply();
    play(t.s, 1);
    return t.s.economy.days[0].cost.lifts ?? 0;
  };
  const dear = run(1.4);
  const cheap = run(0.7);
  say(dear > cheap * 1.15, `a day's lifts at 1.40 of the usual price cost ${money(dear)}, at 0.70 ${money(cheap)}`);
}

console.log('\n— the insurer —');
{
  const { s } = base;
  const first = s.economy.days[0].cost.insurance ?? 0;
  const last = s.economy.days[WINTER_DAYS - 1].cost.insurance ?? 0;
  note(`the starter resort: ${money(first)} on the first day, ${money(last)} on the last of the winter; ${s.manage.claims.toFixed(1)} claims remembered, a load of ${Math.round(s.manage.load * 100)} %`);
  say(first > 80 && first < 400 && s.manage.load < 0.8, 'a careful winter leaves the premium near where it began');
  const rough = fresh();
  rough.s.people.accidents = 6;
  play(rough.s, 12);
  const load = rough.s.manage.load;
  say(load > s.manage.load + 0.3 && /insurer has/.test(rough.news.join('|')), `twelve days with six times the accidents: a load of ${Math.round(load * 100)} % (${money(rough.s.economy.days[11].cost.insurance ?? 0)} a day), and the insurer says so`);
  rough.s.people.accidents = 0;
  const was = rough.s.manage.claims;
  play(rough.s, 20);
  say(rough.s.manage.claims < was * 0.5, `twenty quiet days later ${rough.s.manage.claims.toFixed(1)} of ${was.toFixed(1)} claims are remembered: one claim adds ${Math.round(CLAIM_LOAD * 100)} %`);
}

console.log('\n— a tour operator —');
{
  const { resort, s, news } = fresh();
  const v = world.village;
  const hotel = put(resort, 'hotel', v.x, v.z)!;
  const guest = put(resort, 'guesthouse', v.x, v.z)!;
  const beds = BUILDING_TYPES.hotel.places + BUILDING_TYPES.guesthouse.places;
  say(!!hotel && !!guest, `a hotel and a guesthouse in the village: ${beds} beds`);
  let day = 0;
  while (!s.manage.offers.some((o) => o.kind === 'tour') && day < 10) {
    play(s, 1);
    day++;
  }
  const o = s.manage.offers.find((x) => x.kind === 'tour');
  say(!!o, o ? `on day ${s.clock.day} an offer: ${s.manage.describe(o).title}, until day ${o.until}` : 'no offer in ten days');
  if (o) {
    const text = s.manage.describe(o);
    note(text.lines[0]);
    const before = sum(s, 'beds');
    const daysBefore = s.economy.days.length;
    const plain = fresh();
    put(plain.resort, 'hotel', v.x, v.z);
    put(plain.resort, 'guesthouse', v.x, v.z);
    play(plain.s, s.clock.day - 1 + 5);
    s.manage.accept(o.id);
    say(s.manage.contracts.length === 1 && !!s.economy.tour, 'taken up');
    play(s, 5);
    const c = s.manage.contracts.find((x) => x.kind === 'tour');
    const with5 = sum(s, 'beds') - before;
    const without5 = sum(plain.s, 'beds', daysBefore);
    say(!!c && c.paid > 0 && c.strikes === 0 && with5 > without5, `five nights: its parties paid ${money(c?.paid ?? 0)}, every bed there every night; lodging took ${money(with5)} against ${money(without5)} without it`);
    play(s, (o.until ?? 0) - s.clock.day + 1);
    say(!s.manage.contracts.some((x) => x.kind === 'tour') && /season is over/.test(news.join('|')), 'it ends with the season, and says what it paid');
    // beds that are not there: the houses shut under it
    const shut = fresh();
    const h2 = put(shut.resort, 'hotel', v.x, v.z)!;
    const g2 = put(shut.resort, 'guesthouse', v.x, v.z)!;
    let d2 = 0;
    while (!shut.s.manage.offers.some((x) => x.kind === 'tour') && d2 < 10) {
      play(shut.s, 1);
      d2++;
    }
    const o2 = shut.s.manage.offers.find((x) => x.kind === 'tour');
    if (o2) {
      shut.s.manage.accept(o2.id);
      shut.resort.setBuilding(h2.id, { open: false });
      shut.resort.setBuilding(g2.id, { open: false });
      play(shut.s, 4);
      say(!shut.s.manage.contracts.length && (shut.s.economy.days.reduce((a, d) => a + (d.cost.penalty ?? 0), 0) > 0) && /ended its contract/.test(shut.news.join('|')), `with the houses shut under it: it leaves after three nights and bills ${money(shut.s.economy.days.reduce((a, d) => a + (d.cost.penalty ?? 0), 0))}`);
    }
  }
}

console.log('\n— a race —');
{
  const { resort, s, news } = fresh();
  const course = resort.runs.find((r) => !resort.featureIssue(r, 'race'))!;
  resort.setRunFeature(course.id, 'race');
  let day = 0;
  while (!s.manage.offers.some((o) => o.kind === 'race') && day < 12) {
    play(s, 1);
    day++;
  }
  const o = s.manage.offers.find((x) => x.kind === 'race');
  say(!!o && dayInfo(o.on ?? 0).weekend, o ? `a course on ${course.name}; on day ${s.clock.day} an offer: ${s.manage.describe(o).title}, for day ${o.on}, a ${dayInfo(o.on ?? 0).weekday}` : 'no offer in twelve days');
  if (o) {
    s.manage.accept(o.id);
    play(s, (o.on ?? 0) - s.clock.day);
    until(s, 10);
    say(course.closed && /Race day/.test(news.join('|')), 'on the morning the run is shut to the public');
    const rating = s.people.rating;
    play(s, 1);
    const took = s.economy.days[s.economy.days.length - 1].inc.sponsor ?? 0;
    say(!course.closed && took > (o.fee ?? 0) && s.manage.racePictures && /race is run/.test(news.join('|')), `run: ${money(took)} from the fee and the spectators; the run is open again; the resort's name ${rating.toFixed(1)} → ${s.people.rating.toFixed(1)}`);
    say(s.manage.visitorsFactor > dayInfo(s.clock.day).visitors, 'and more think of coming for the days after');
  }
  // a course that is not fit
  const bad = fresh();
  const c2 = bad.resort.runs.find((r) => !bad.resort.featureIssue(r, 'race'))!;
  bad.resort.setRunFeature(c2.id, 'race');
  let d2 = 0;
  while (!bad.s.manage.offers.some((x) => x.kind === 'race') && d2 < 12) {
    play(bad.s, 1);
    d2++;
  }
  const o2 = bad.s.manage.offers.find((x) => x.kind === 'race');
  if (o2) {
    bad.s.manage.accept(o2.id);
    bad.resort.setRunGroom(c2.id, false);
    play(bad.s, (o2.on ?? 0) - bad.s.clock.day - 1);
    c2.surface = 0.3;
    play(bad.s, 1);
    until(bad.s, 9);
    say(!bad.s.manage.contracts.length && /called off/.test(bad.news.join('|')) && (bad.s.economy.today.cost.penalty ?? 0) > 0, `left ungroomed: called off on the morning, and it costs ${money(bad.s.economy.today.cost.penalty ?? 0)}`);
  }
}

console.log('\n— a sponsor —');
{
  const { resort, s, news } = fresh();
  play(s, 2);
  let day = 0;
  while (!s.manage.offers.some((o) => o.kind === 'sponsor') && day < 14) {
    play(s, 1);
    day++;
  }
  const o = s.manage.offers.find((x) => x.kind === 'sponsor');
  if (!o) {
    // (a sponsor wants a cabin or chair that carries 1,500 a day at a resort well spoken of: not every starter has one)
    until(s, 16.5);
    const most = Math.max(0, ...resort.lifts.filter((l) => !onSnow(l.type)).map((l) => s.people.lifts.get(l.id)?.ridesToday ?? 0));
    say(most < 1500 || s.people.rating < 58, `no offer in a fortnight: the busiest lift had carried ${most} by half past four, and the resort's name stands at ${s.people.rating.toFixed(0)} (a sponsor wants 1,500 a day and 58)`);
  } else say(true, `on day ${s.clock.day} an offer: ${s.manage.describe(o).title}, ${money(o.perDay ?? 0)} a day`);
  if (o) {
    const lift = resort.lifts.find((l) => l.id === o.liftId)!;
    const own = lift.name;
    s.manage.accept(o.id);
    say(lift.name === sponsorName(o.who), `the lift is called ${lift.name}`);
    const from = s.economy.days.length;
    play(s, 3);
    say(Math.abs(sum(s, 'sponsor', from) - 3 * (o.perDay ?? 0)) < 1, `three days running: ${money(sum(s, 'sponsor', from))}`);
    resort.setLiftMode(lift.id, 'closed');
    play(s, 3);
    say(!s.manage.contracts.length && lift.name === own && /taken its name off/.test(news.join('|')), `three days standing still: the sponsor goes, and it is ${lift.name} again`);
  }
}

console.log('\n— saved and loaded —');
{
  const { resort, s } = fresh();
  const v = world.village;
  put(resort, 'hotel', v.x, v.z);
  put(resort, 'guesthouse', v.x, v.z);
  const course = resort.runs.find((r) => !resort.featureIssue(r, 'race'))!;
  resort.setRunFeature(course.id, 'race');
  until(s, 8);
  s.manage.peak = 1;
  s.manage.halfDay = 3;
  s.manage.setSeason(2);
  s.manage.setLocals(true);
  play(s, 6);
  for (const o of [...s.manage.offers]) s.manage.accept(o.id);
  s.manage.fixPower();
  s.manage.claim(7);
  const data = JSON.parse(JSON.stringify({ resort: resort.serialize(), session: s.serialize() }));
  const w2 = generateWorld(seed);
  const r2 = new Resort(w2, scatterWorld(w2).forestDensity);
  r2.restore(data.resort);
  const s2 = new Session(r2, seed);
  s2.restore(data.session);
  const a = s.manage;
  const b = s2.manage;
  say(b.peak === 1 && b.halfDay === 3 && b.season === 2 && b.locals && b.seasonSold?.holders === a.seasonSold?.holders && b.localsSold?.n === a.localsSold?.n, `prices and passes: ${b.seasonSold?.holders} season passes, ${b.localsSold?.n} locals`);
  say(b.isFixed && b.power === a.power && Math.abs(b.claims - a.claims) < 0.01, `power fixed at ${b.power.toFixed(2)}, ${b.claims.toFixed(1)} claims`);
  say(b.contracts.length === a.contracts.length && b.offers.length === a.offers.length && JSON.stringify(b.contracts) === JSON.stringify(a.contracts), `${b.contracts.length} contracts (${b.contracts.map((c) => c.kind).join(', ') || 'none'}) and ${b.offers.length} offers`);
  say(s2.economy.surcharge === s.economy.surcharge && s2.economy.afternoon === s.economy.afternoon && s2.people.late === s.people.late && (s2.economy.tour?.beds ?? 0) === (s.economy.tour?.beds ?? 0), 'and today\'s figures stand as they stood');
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
