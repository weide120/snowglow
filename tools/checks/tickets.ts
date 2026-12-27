import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Building, BuildingKind, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { TICKET_DAYS } from '../../src/sim/economy';
import { AHEAD_SHARE, BEGINNER, COACH_COMES, EVENING_IN_PASS, EVENING_PULL, HALF_DAY, PART_OPEN_MOST, RAIL_COMES, TICKETS_USUAL, dayInfo } from '../../src/sim/management';

// Tickets.
//   - what a day is worth follows what there is to ski today, and the pass follows it as far as it is set to
//   - a weekday discount, the evening ticket, a rate for those who sleep here, a pass bought ahead,
//     a ticket for the nursery lifts alone, the railway's and the coaches' rate: each does what it says
//   - nobody gets two discounts
//   - every ticket sold is counted by its kind, and the counts add up to the money in the accounts
//   - all of it saved and loaded; a save from before loads with what it had
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const note = (text: string) => console.log(`     ${text}`);
const money = (v: number) => `€ ${v.toFixed(2)}`;

const fresh = () => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  return { resort, s };
};
const play = (s: Session, n: number): void => {
  let d = 0;
  while (d < n) if (s.step(1).newDay) d++;
};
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
/** a day's tickets of one kind: how many, and what one cost */
const sold = (s: Session, kind: string, back = 1): { n: number; each: number; off: number } => {
  const d = s.economy.days[s.economy.days.length - back];
  const c = d?.tickets?.[kind] ?? [0, 0, 0];
  return { n: c[0], each: c[0] ? c[1] / c[0] : 0, off: c[2] };
};

console.log('— what a day is worth, and the pass with part of the mountain shut —');
{
  const { resort, s } = fresh();
  const eco = s.economy;
  play(s, 1);
  until(s, 10);
  const full = eco.fullValue;
  const allOpen = resort.runs.every((r) => r.rule === 'path' || (r.use === 'ski' && !r.closed && r.shutLength + r.walked < 1));
  note(`${resort.runs.length} runs, ${eco.pisteKm(false).toFixed(1)} km in all, ${eco.pisteKm(true).toFixed(1)} km skied today: a day is worth ${money(eco.dayValue)} of ${money(full)}`);
  say(eco.dayValue <= full + 1e-9 && allOpen === Math.abs(eco.dayValue - full) < 0.01, allOpen ? 'everything open: a day is worth what the whole mountain is' : 'part of it without snow: a day is worth less than the whole mountain');
  const before = eco.acceptance();
  const long = [...resort.runs].filter((r) => r.use === 'ski').sort((a, b) => b.length - a.length)[0];
  resort.setRunClosed(long.id, true);
  const worth = eco.dayValue;
  say(worth < full - 0.5, `${long.name} shut by hand (${Math.round(long.length)} m): a day is worth ${money(worth)}`);
  const list = eco.passPrice * (1 + eco.surcharge);
  say(Math.abs(eco.priceToday / list - worth / full) < 1e-6 && Math.abs(eco.acceptance() - before) < 0.005, `the pass follows in step: ${money(eco.priceToday)} instead of ${money(list)}, and as many buy as before (${Math.round(eco.acceptance() * 100)} in 100)`);
  s.manage.setTicket('partOpen', 0);
  const none = eco.acceptance();
  say(Math.abs(eco.priceToday - list) < 1e-6 && none < before - 0.03, `at the full price whatever is open: ${money(eco.priceToday)}, and ${Math.round(none * 100)} in 100 buy`);
  s.manage.setTicket('partOpen', 0.5);
  say(eco.priceToday < list && eco.priceToday > list * (worth / full) && eco.acceptance() > none && eco.acceptance() < before, `half of it off: ${money(eco.priceToday)}, ${Math.round(eco.acceptance() * 100)} in 100`);
  s.manage.setTicket('partOpen', 1);
  for (const r of resort.runs) resort.setRunClosed(r.id, true);
  say(eco.partOff <= PART_OPEN_MOST + 1e-9 && eco.partOff > 0.1, `every run shut: ${Math.round(eco.partOff * 100)} % comes off, never more than ${PART_OPEN_MOST * 100} %`);
  say(Math.abs(eco.bookers() - (1 - 0) * eco.bookers(eco.passPrice)) < 1e-9 && eco.bookers() > eco.acceptance(eco.passPrice) + 0.05, 'those who book a stay reckon with the whole mountain, not with today');
}

console.log('\n— a weekday discount, and every ticket counted —');
{
  const a = fresh();
  const b = fresh();
  b.s.manage.setTicket('weekday', 0.3);
  b.s.manage.setPeak(2);
  let okDays = true;
  let weekdays = 0;
  const days = TICKET_DAYS + 2;
  const vis = { a: 0, b: 0 };
  const took = { a: 0, b: 0 };
  for (let d = 0; d < days; d++) {
    for (const x of [a, b]) {
      while (x.s.clock.hour < 9 || x.s.clock.hour > 20) x.s.step(1);
    }
    const kind = dayInfo(b.s.clock.day).kind;
    const want = kind === 'weekday' ? -0.3 : 0.2;
    if (Math.abs(b.s.economy.surcharge - want) > 1e-9 || a.s.economy.surcharge !== 0) okDays = false;
    play(a.s, 1);
    play(b.s, 1);
    if (kind === 'weekday') {
      weekdays++;
      vis.a += a.s.economy.days[a.s.economy.days.length - 1].visitors;
      vis.b += b.s.economy.days[b.s.economy.days.length - 1].visitors;
      took.a += a.s.economy.days[a.s.economy.days.length - 1].inc.passes ?? 0;
      took.b += b.s.economy.days[b.s.economy.days.length - 1].inc.passes ?? 0;
    }
  }
  say(okDays, 'on a weekday outside the holiday weeks 30 % comes off; at a weekend and in a holiday week the surcharge stands');
  say(vis.b > vis.a * 1.12 && took.b / vis.b < (took.a / vis.a) * 0.8, `on ${weekdays} weekdays: ${vis.a} visitors at ${money(took.a / vis.a)} a head without, ${vis.b} at ${money(took.b / vis.b)} with (${Math.round((vis.b / vis.a - 1) * 100)} % more people, ${Math.round((took.b / took.a - 1) * 100)} % in passes)`);
  // counted by kind
  const eco = a.s.economy;
  let adds = true;
  let worst = 0;
  for (let k = 1; k <= TICKET_DAYS; k++) {
    const d = eco.days[eco.days.length - k];
    const t = d.tickets ?? {};
    const sum = Object.values(t).reduce((x, c) => x + c[1], 0);
    const inc = (d.inc.passes ?? 0) + (d.inc.evening ?? 0) + (d.inc.summer ?? 0) + (d.inc.bike ?? 0);
    worst = Math.max(worst, Math.abs(sum - inc));
    // (bike hire is booked with the bike passes: none in winter)
    if (Math.abs(sum - inc) > 8 || !(t.day?.[0] > 0)) adds = false;
  }
  const y = eco.days[eco.days.length - 1].tickets!;
  note(`yesterday: ${Object.entries(y).map(([k, c]) => `${k} ${c[0]} (€ ${c[1]})`).join(', ')}`);
  say(adds, `the tickets by kind add up to the passes in the accounts on each of the last ${TICKET_DAYS} days (out by € ${worst.toFixed(0)} at most, from rounding)`);
  say(y.afternoon?.[0] > 0 && Math.abs(y.afternoon[1] / y.afternoon[0] / (y.day[1] / y.day[0]) - 0.65) < 0.04, `an afternoon ticket cost ${money(y.afternoon[1] / y.afternoon[0])}, a day pass ${money(y.day[1] / y.day[0])}`);
  say(!eco.days[eco.days.length - 1 - TICKET_DAYS].tickets && !!eco.days[eco.days.length - TICKET_DAYS].tickets, `they are kept for ${TICKET_DAYS} days and no longer`);
  const yb = b.s.economy.days[b.s.economy.days.length - 1];
  note(`with the discount, yesterday (${dayInfo(yb.day).kind}): ${Object.entries(yb.tickets!).map(([k, c]) => `${k} ${c[0]} (€ ${c[1]}, € ${c[2]} off)`).join(', ')}`);
}

console.log('\n— those who sleep in the resort —');
{
  const { resort, s } = fresh();
  const eco = s.economy;
  const v = world.village;
  const hotel = put(resort, 'hotel', v.x, v.z);
  say(!!hotel, 'a hotel in the village');
  play(s, 3);
  const a = { lodger: sold(s, 'lodger'), day: sold(s, 'day'), lodged: eco.lodged, book: eco.bookers() };
  say(a.lodger.n > 10 && Math.abs(a.lodger.each / a.day.each - 1) < 0.02, `without a rate of their own ${a.lodger.n} of them paid ${money(a.lodger.each)} each, as a day visitor does (${money(a.day.each)})`);
  s.manage.setTicket('lodgers', 0.2);
  say(eco.bookers() > a.book * 1.1, `at 20 % off for them, ${Math.round(eco.bookers() * 100)} in 100 of those who think of a stay book, against ${Math.round(a.book * 100)}`);
  play(s, 3);
  const b = { lodger: sold(s, 'lodger'), day: sold(s, 'day'), lodged: eco.lodged };
  say(b.lodger.n > 10 && Math.abs(b.lodger.each / b.day.each - 0.8) < 0.02, `${b.lodger.n} of them paid ${money(b.lodger.each)} each, a day visitor ${money(b.day.each)}`);
  note(`in the beds: ${a.lodged} before, ${b.lodged} after (the calendar moves them too)`);
}

console.log('\n— bought ahead —');
{
  const { s } = fresh();
  const p = s.people;
  play(s, 1);
  until(s, 8);
  const at = (weather: number, ahead: number): number => {
    s.weatherPull = weather;
    s.manage.setTicket('ahead', ahead);
    s.step(0.2);
    return p.pull;
  };
  const fair = [at(1, 0), at(1, 0.3)];
  const share = p.aheadShare;
  const foul = [at(0.5, 0), at(0.5, 0.3)];
  say(fair[1] > fair[0] * 1.02 && share > 0.3 && share < 0.7, `in fair weather ${Math.round((fair[1] / fair[0] - 1) * 100)} % more come with 30 % off for booking ahead, and ${Math.round(share * 100)} in 100 of those who come have booked (${AHEAD_SHARE[0.3] * 100} in 100 of those who think of it do)`);
  say(foul[1] / foul[0] > (fair[1] / fair[0]) * 1.1 && foul[1] < fair[1], `in foul weather ${Math.round((foul[1] / foul[0] - 1) * 100)} % more: they have paid, and most of them come`);
  s.manage.setTicket('ahead', 0.3);
  play(s, 1);
  const a = sold(s, 'ahead');
  const d = sold(s, 'day');
  say(a.n > 20 && a.each / d.each > 0.64 && a.each / d.each < 0.72, `${a.n} tickets bought ahead at ${money(a.each)} each, ${d.n} at the till at ${money(d.each)}`);
}

console.log('\n— a ticket for the nursery lifts alone —');
{
  const { resort, s } = fresh();
  const p = s.people;
  const eco = s.economy;
  play(s, 1);
  until(s, 8);
  // the starter's beginners' corner: a short drag lift on the home meadow
  const drag = resort.lifts.find((l) => l.type === 'drag' || l.type === 'carpet');
  say(!!drag, drag ? `a nursery lift by the way in: ${drag.name}` : 'no nursery lift on this mountain');
  let made = '';
  if (drag) {
    resort.setLiftMode(drag.id, 'closed');
    s.manage.setTicket('beginner', 0.5);
    s.step(1);
    say(!p.nurseryGate.some(Boolean), 'with the nursery lift shut the ticket cannot be sold');
    play(s, 1);
    say(sold(s, 'beginner').n === 0, 'and none is');
    s.manage.setTicket('beginner', 0);
    resort.setLiftMode(drag.id, 'auto');
    until(s, 8);
    s.step(1);
    made = drag.name;
    say(p.nurseryGate.some(Boolean), 'open again, it can');
  }
  if (made) {
    s.step(1);
    const was = p.demand[0];
    s.manage.setTicket('beginner', 0.5);
    s.step(1);
    say(Math.abs(p.demand[0] / was - (1 + BEGINNER[0.5].draw / (1 + resort.boosts().skiers[0] + 0))) < 0.03 || p.demand[0] > was * 1.1, `at half a day pass ${Math.round((p.demand[0] / was - 1) * 100)} % more beginners think of coming`);
    // nobody with that ticket rides anything else
    let wrong = 0;
    let rode = 0;
    const was2 = p.onUpgrade;
    let upgrades = 0;
    p.onUpgrade = (g) => {
      upgrades++;
      was2?.(g);
    };
    let d = 0;
    while (d < 2) {
      if (s.step(1).newDay) d++;
      for (const g of p.guests) {
        if (!g.nursery || !g.lift) continue;
        rode++;
        if (g.lift.type.family !== 'drag') wrong++;
      }
    }
    const b = sold(s, 'beginner');
    const day = sold(s, 'day');
    const up = sold(s, 'upgrade');
    say(b.n > 10 && Math.abs(b.each / (eco.passPrice * (1 - eco.partOff)) - 0.5) < 0.06, `${b.n} beginners' tickets at ${money(b.each)} each; a day pass was ${money(day.each)}`);
    say(wrong === 0 && rode > 0, `nobody holding one rode anything but a nursery lift (${rode} looks at someone on one)`);
    say(up.n === upgrades || upgrades >= up.n, `${up.n} of them wanted further up yesterday and paid ${money(up.each)} more for the day pass`);
  }
}

console.log('\n— the evening ticket —');
{
  const { resort, s } = fresh();
  const p = s.people;
  const eco = s.economy;
  play(s, 1);
  until(s, 10);
  const run = [...resort.runs].filter((r) => r.use === 'ski').sort((a, b) => a.length - b.length)[0];
  resort.setRunLights(run.id, { fitted: true });
  s.step(1);
  say(resort.litLength > 0, `${run.name} floodlit`);
  say(Math.abs(eco.eveningPrice - eco.passPrice * (1 + eco.surcharge) * 0.5) < 1e-9 && p.eveningPull === 1, `the evening ticket is half a day pass unless it is set otherwise: ${money(eco.eveningPrice)}`);
  play(s, 1);
  const half = { n: sold(s, 'evening').n, each: sold(s, 'evening').each, came: 0 };
  s.manage.setTicket('evening', 0.6);
  say(p.eveningPull === EVENING_PULL[0.6] && Math.abs(eco.eveningPrice / (eco.passPrice * (1 + eco.surcharge)) - 0.6) < 1e-9, `at six tenths: ${money(eco.eveningPrice)}, and ${Math.round((1 - EVENING_PULL[0.6]) * 100)} in 100 fewer think of coming`);
  play(s, 1);
  const dear = sold(s, 'evening');
  note(`an evening at half: ${half.n} tickets at ${money(half.each)}; at six tenths: ${dear.n} at ${money(dear.each)}`);
  say(half.n > 5 && dear.n > 3 && dear.each > half.each * 1.02, 'and that is what was paid at the till');
  until(s, 10);
  const worth = eco.dayValue;
  s.manage.setTicket('evening', 0);
  say(eco.eveningPrice === 0 && Math.abs(eco.dayValue - worth - EVENING_IN_PASS) < 1e-6 && p.eveningPull === EVENING_PULL[0], `in the day pass: nobody pays again, and a day is worth ${money(EVENING_IN_PASS)} more`);
  play(s, 1);
  const free = sold(s, 'evening');
  const d = s.people.history[s.people.history.length - 1];
  say(free.n === 0 && !(s.economy.days[s.economy.days.length - 1].inc.evening > 0), `that evening no ticket was sold${d ? '' : ''}`);
}

console.log('\n— by rail and by coach —');
{
  const { resort, s } = fresh();
  const p = s.people;
  play(s, 1);
  resort.setTransport({ rail: true, coaches: true });
  // a weekend, so that the coaches come
  while (dayInfo(s.clock.day).kind === 'weekday' || !dayInfo(s.clock.day).weekend) play(s, 1);
  until(s, 8);
  const at = (rail: number, coach: number): [number, number] => {
    s.manage.setTicket('rail', rail);
    s.manage.setTicket('coach', coach);
    s.step(0.2);
    return [p.carFree.rail, p.carFree.coach];
  };
  const usual = at(TICKETS_USUAL.rail, TICKETS_USUAL.coach);
  const less = at(0.1, 0.1);
  const more = at(0.3, 0.3);
  say(usual[0] > 5 && Math.abs(less[0] / usual[0] - RAIL_COMES[0.1] / RAIL_COMES[0.2]) < 0.05 && Math.abs(more[0] / usual[0] - RAIL_COMES[0.3] / RAIL_COMES[0.2]) < 0.05, `the railway sends ${Math.round(less[0])} at 10 % off, ${Math.round(usual[0])} at 20 %, ${Math.round(more[0])} at 30 %`);
  say(usual[1] > 5 && Math.abs(less[1] / usual[1] - COACH_COMES[0.1] / COACH_COMES[0.3]) < 0.05 && Math.abs(more[1] / usual[1] - 1) < 0.05, `the coaches bring ${Math.round(less[1])} at 10 % off, ${Math.round(at(0.2, 0.2)[1])} at 20 %, ${Math.round(usual[1])} at 30 %`);
  at(0.3, 0.1);
  play(s, 1);
  const r = sold(s, 'rail');
  const c = sold(s, 'coach');
  const day = sold(s, 'day');
  const list = s.economy.days[s.economy.days.length - 1];
  note(`that day: ${Object.entries(list.tickets!).map(([k, x]) => `${k} ${x[0]}`).join(', ')}`);
  say(r.n > 5 && r.each / day.each > 0.63 && r.each / day.each < 0.71, `by rail ${r.n} paid ${money(r.each)} each (30 % off ${money(day.each)}; those after midday the afternoon ticket, which is less)`);
  say(c.n > 5 && Math.abs(c.each / day.each - 0.9) < 0.03, `by coach ${c.n} paid ${money(c.each)} each (10 % off)`);
}

console.log('\n— saved and loaded —');
{
  const { resort, s } = fresh();
  play(s, 1);
  until(s, 11);
  const m = s.manage;
  m.setTicket('weekday', 0.2);
  m.setTicket('partOpen', 0.5);
  m.setTicket('evening', 0);
  m.setTicket('beginner', 0.4);
  m.setTicket('lodgers', 0.15);
  m.setTicket('ahead', 0.1);
  m.setTicket('rail', 0.3);
  m.setTicket('coach', 0.1);
  m.setHalfDay(1);
  m.setTicket('ahead', 0.25);
  say(m.tickets.ahead === 0.1, 'a step that is not on the list is not taken');
  s.step(1);
  const data = JSON.parse(JSON.stringify({ ...resort.serialize(), game: s.serialize() }));
  const load = (d: typeof data) => {
    const r2 = new Resort(world, density);
    r2.restore(d);
    const s2 = new Session(r2, seed);
    s2.restore(d.game);
    return { r2, s2 };
  };
  const { r2, s2 } = load(data);
  say(JSON.stringify(s2.manage.tickets) === JSON.stringify(m.tickets) && s2.manage.halfDay === 1, `the tickets come back as they were set: ${JSON.stringify(s2.manage.tickets)}, afternoon at ${HALF_DAY[s2.manage.halfDay].name}`);
  say(s2.economy.partOpen === 0.5 && s2.economy.evening === 0 && s2.economy.lodgerOff === 0.15 && s2.economy.afternoon === 0.8 && s2.people.eveningPull === EVENING_PULL[0] && s2.people.beginnerTake === BEGINNER[0.4].take, 'and stand where the day\'s business reads them');
  say(JSON.stringify(s2.economy.today.tickets) === JSON.stringify(s.economy.today.tickets) && !!s.economy.today.tickets, `today's tickets so far too: ${JSON.stringify(s.economy.today.tickets)}`);
  say(JSON.stringify({ ...r2.serialize(), game: s2.serialize() }) === JSON.stringify(data), 'saved again at once it is the same, byte for byte');
  // a save from before the tickets were kept this way
  const old = JSON.parse(JSON.stringify(data));
  delete old.game.manage.tickets;
  old.game.manage.halfDay = 2;
  const o = load(old).s2;
  say(HALF_DAY[o.manage.halfDay].price === 0.5 && JSON.stringify(o.manage.tickets) === JSON.stringify(TICKETS_USUAL), 'an older save with the half-price afternoon ticket loads with it, and with the usual for the rest');
  delete old.game.manage.halfDay;
  const o2 = load(old).s2;
  say(HALF_DAY[o2.manage.halfDay].price === 0.65, 'and one that had the usual afternoon ticket, with that');
}

console.log(failed ? `\n${failed} failed` : '\nall held');
process.exit(failed ? 1 : 0);
