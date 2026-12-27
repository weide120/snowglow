import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Building, BuildingKind, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { WINTER_DAYS, YEAR_DAYS } from '../../src/sim/clock';
import { Ask, AskKind, BUS_SHARE, Council, FEST_COST, FEST_PULL, GIFTS, GIFT_SWAY, LATE_BARS, LEANS_MOST, LEAN_SWAY, PLEDGES, PLEDGE_DAYS, PROMISE_SWAY, RENT, SEATS, SEAT_ORDER, SeatId } from '../../src/sim/council';
import { dayInfo } from '../../src/sim/management';

// The village council, which sits only when it is called.
//   - off: nothing of it is there. No rent, no closed land, no requests, nothing in the save
//   - called: land marked out where nothing stands; plans on it refused by name, allowed once it is open
//   - rent by the hectare, every day
//   - five seats whose goodwill follows reasons that can be read, and what the resort does
//   - what they ask: done, promised (kept and broken), refused, left lying
//   - motions: a gift, a promise and the investor's weight behind them; the vote on Monday;
//     the valley voting itself when the council has been leant on too often
//   - a pledge to build, kept and broken
//   - what a carried motion does: land opened, the bus shared, the bars open late, a festival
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

const fresh = (on = true) => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  const news: string[] = [];
  s.news = ((text: string) => news.push(text)) as typeof s.news;
  if (on) s.council.setOn(true);
  return { resort, s, news, c: s.council };
};
const play = (s: Session, n: number): void => {
  let d = 0;
  while (d < n) if (s.step(1).newDay) d++;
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
const cost = (s: Session, row: string, from = 0): number => s.economy.days.slice(from).reduce((a, d) => a + (d.cost[row] ?? 0), 0) + (s.economy.today.cost[row] ?? 0);
const closed = (issues: string[]) => issues.some((i) => i.includes('closed to building'));
const says = (c: Council, seat: SeatId, part: string) => c.reasons(seat).some((r) => r.text.includes(part));
const will = (c: Council) => SEAT_ORDER.map((s) => `${SEATS[s].short.toLowerCase()} ${Math.round(c.goodwill[s])}`).join(', ');
const setAll = (c: Council, g: number) => SEAT_ORDER.forEach((s) => (c.goodwill[s] = g));
/** put a request on the table as the council would */
let key = 9000;
const table = (c: Council, s: Session, kind: AskKind, seat: SeatId, more: Partial<Ask> = {}): Ask => {
  const a: Ask = { key: key++, kind, seat, title: `Test: ${kind}`, text: '', pay: 0, doable: true, due: 0, asked: s.clock.day, lapses: s.clock.day + 3, ...more };
  c.asks.push(a);
  return a;
};
const vote = (c: Council) => (c as unknown as { vote(): void }).vote();
const built = !!fresh(false).resort.runs.length;

console.log('— off unless it is called —');
{
  const { resort, s, c, news } = fresh(false);
  say(!c.on && resort.reserved === null && c.parcels.length === 0 && c.visitorsFactor === 1, 'a new mountain has no council: no seats sit, no land is closed');
  play(s, 3);
  say(cost(s, 'rent') === 0 && cost(s, 'parish') === 0 && c.asks.length === 0 && !news.some((n) => /council|ask/i.test(n)), `three days on: no rent (${money(cost(s, 'rent'))}), nothing for the parish, nobody at the door`);
  say(JSON.stringify(c.serialize()) === '{}', 'and nothing of it goes into the save');
  say(c.move('fest', { gift: 0, promised: [], lean: false }) !== '' && !c.givePledge(1) && c.pending === null, 'a motion or a pledge is not taken while it does not sit');
}

console.log('— called: the land —');
{
  const { resort, s, c, news } = fresh(false);
  c.setOn(true);
  note(c.parcels.map((p) => `${p.name} (${p.kind}), ${Math.round(p.r)} m across at ${Math.round(world.heightAt(p.x, p.z))} m`).join('; ') || 'no land marked out');
  say(c.on && c.parcels.length >= 1 && c.parcels.every((p) => !p.open) && resort.reserved !== null, `${c.parcels.length} ${c.parcels.length === 1 ? 'piece' : 'pieces'} of land marked out and closed`);
  say(news.some((n) => n.includes('The village council sits')), 'and the owner is told');
  // nothing that stands is on it
  let on = 0;
  for (const r of resort.runs) for (let i = 0; i < r.count; i++) if (c.heldAt(r.line[i * 3], r.line[i * 3 + 2], r.width / 2)) on++;
  for (const l of resort.lifts) for (const st of l.stations) if (c.heldAt(st.x, st.z, 10)) on++;
  for (const b of resort.buildings) if (c.heldAt(b.x, b.z, 10)) on++;
  for (const h of world.houses) if (c.heldAt(h.x, h.z, 10)) on++;
  if (c.heldAt(world.village.x, world.village.z, world.village.r)) on++;
  say(on === 0, `nothing that stands lies on closed land (${on} things do)`);
  const edge = world.size / 2;
  say(c.parcels.every((p) => Math.abs(p.x) + p.r < edge && Math.abs(p.z) + p.r < edge), 'every piece lies on the map');
  const p = c.parcels[0];
  const b = resort.planBuilding('kiosk', p.x, p.z);
  say(closed(b.issues) && b.issues.some((i) => i.includes(p.name)), `a kiosk planned on ${p.name}: “${b.issues.find((i) => i.includes('closed')) ?? ''}”`);
  say(closed(resort.planRun([p.x - 80, p.z - 40, p.x + 80, p.z + 40], 30).issues), 'a run across it is refused for the same reason');
  say(closed(resort.planTrail([p.x - 80, p.z - 40, p.x + 80, p.z + 40]).issues), 'a summer trail too');
  say(closed(resort.planLift('chair4', [{ x: p.x - 150, z: p.z }, { x: p.x + 150, z: p.z }]).issues), 'and a lift');
  // a lift that only passes over it
  const over = resort.planLift('chair4', [{ x: p.x - p.r - 120, z: p.z }, { x: p.x + p.r + 120, z: p.z }]);
  say(closed(over.issues), 'a lift whose line crosses it, with both stations outside, is refused as well');
  say(!closed(resort.planBuilding('kiosk', p.x + p.r + 60, p.z).issues) && !closed(resort.planBuilding('kiosk', p.x - p.r - 60, p.z).issues), 'just outside it nothing of the kind is said');
  say(!closed(resort.planBuilding('kiosk', p.x, p.z, undefined, -1, true).issues), 'a villager building on the village’s own land is not held back');
  p.open = true;
  c.apply();
  say(!closed(resort.planBuilding('kiosk', p.x, p.z).issues) && !closed(resort.planRun([p.x - 80, p.z - 40, p.x + 80, p.z + 40], 30).issues), 'once it is open, plans there are judged like anywhere else');
  p.open = false;
  c.apply();
  // dismissed and called again
  const was = JSON.stringify(c.parcels);
  setAll(c, 61);
  c.setOn(false);
  say(resort.reserved === null && !closed(resort.planBuilding('kiosk', p.x, p.z).issues) && c.visitorsFactor === 1, 'dismissed: the land is free again');
  play(s, 1);
  say(cost(s, 'rent') === 0, 'and no rent is paid');
  c.setOn(true);
  say(JSON.stringify(c.parcels) === was && c.goodwill.farmers === 61 && closed(resort.planBuilding('kiosk', p.x, p.z).issues), 'called again: the same land, and the seats think what they thought');
}

console.log('— rent —');
{
  const { s, c } = fresh();
  const ha = c.hectares;
  const perDay = (ha * RENT[1]) / YEAR_DAYS;
  play(s, 2);
  const paid = s.economy.days.slice(-2).map((d) => d.cost.rent ?? 0);
  if (built) {
    say(ha > 3 && Math.abs(paid[0] - perDay) < perDay * 0.01 && Math.abs(paid[1] - perDay) < perDay * 0.01, `${ha.toFixed(1)} hectares under pistes and lifts at ${money(RENT[1])}: ${money(c.rentYear)} a year, ${money(paid[0])} a day`);
    const before = c.target('farmers');
    c.raiseRent();
    say(c.rent === 2 && c.target('farmers') >= before + 9 && says(c, 'farmers', 'generous'), `raised of the owner’s own accord to ${money(RENT[2])}: the farmers’ goodwill heads from ${Math.round(before)} to ${Math.round(c.target('farmers'))}`);
    play(s, 1);
    const now = s.economy.days[s.economy.days.length - 1].cost.rent ?? 0;
    say(Math.abs(now - (ha * RENT[2]) / YEAR_DAYS) < 1, `and the day costs ${money(now)}`);
  } else {
    say(ha === 0 && paid.every((v) => v === 0), 'nothing is built, so no land is rented');
  }
}

if (!built) {
  console.log('— a mountain with nothing on it —');
  const { resort, s, c, news } = fresh();
  note(`at the start: ${will(c)}`);
  const all = c.motions();
  say(all.length === c.parcels.length && all.every((m) => m.kind === 'open'), `the only motions are for the ${c.parcels.length} pieces of closed land: no rent to lower, no lifts to hold a festival under`);
  setAll(c, 82);
  const p = c.parcels[0];
  c.move(`open:${p.id}`, { gift: 0, promised: [], lean: false });
  for (let d = 0; d < 7; d++) {
    setAll(c, 82);
    play(s, 1);
  }
  say(s.clock.day === 8 && p.open && !closed(resort.planBuilding('kiosk', p.x, p.z).issues) && c.results[0]?.text.includes('carried'), `Monday morning: ${c.results[0]?.text}`);
  play(s, 5);
  say(c.asks.length === 0 && !news.some((n) => /\bask(s)?: /.test(n)), 'in twelve days nobody comes asking: there is nothing to ask of yet');
  const data = JSON.parse(JSON.stringify({ resort: resort.serialize(), session: s.serialize() }));
  const w2 = generateWorld(seed);
  const r2 = new Resort(w2, scatterWorld(w2).forestDensity);
  r2.restore(data.resort);
  const s2 = new Session(r2, seed);
  s2.restore(data.session);
  const q = s2.council.parcels.find((x) => !x.open);
  say(s2.council.on && JSON.stringify(s2.council.parcels) === JSON.stringify(c.parcels) && (!q || closed(r2.planBuilding('kiosk', q.x, q.z).issues)), 'saved and loaded: the council sits, the opened land is open and the rest closed');
  console.log(failed ? `\n${failed} FAILED` : '\nall held (the seats, the requests, the votes and the pledge are checked on the mountains that begin with a resort)');
  process.exit(failed ? 1 : 0);
}

console.log('— the seats and their reasons —');
{
  const { resort, s, c } = fresh();
  note(`at the start: ${will(c)}`);
  say(SEAT_ORDER.every((id) => c.goodwill[id] >= 30 && c.goodwill[id] <= 70) && SEAT_ORDER.every((id) => Math.abs(c.goodwill[id] - c.target(id)) < 0.01), 'every seat starts where its reasons put it, between cool and friendly');
  say(SEAT_ORDER.every((id) => c.reasons(id).every((r) => r.text.length > 8 && Number.isFinite(r.value))), 'and every reason can be read');
  const t0 = Object.fromEntries(SEAT_ORDER.map((id) => [id, c.target(id)])) as Record<SeatId, number>;
  s.manage.setLocals(true);
  say(c.target('young') >= t0.young + 6.5 && c.target('families') >= t0.families + 2.5 && c.target('farmers') >= t0.farmers + 2.5, `the locals’ pass: the young from ${Math.round(t0.young)} towards ${Math.round(c.target('young'))}, the families and the farmers a little`);
  const y1 = c.target('young');
  const staff = put(resort, 'staff', world.village.x, world.village.z);
  say(!!staff && c.target('young') >= y1 + 3.5 && says(c, 'young', 'staff house'), 'a staff house: somewhere for the young to live');
  if (built) {
    const run = resort.runs.find((r) => !r.trail)!;
    const f1 = c.target('families');
    const y2 = c.target('young');
    const g1 = c.target('forester');
    resort.setRunLights(run.id, { fitted: true, on: true });
    say(c.target('families') <= f1 - 1.5 && c.target('young') >= y2 + 6 && c.target('forester') <= g1 - 1.5, `floodlights on ${run.name}: the young are glad of it, the old families and the forester are not`);
  }
  // forest felled, as the resort counts it
  const g2 = c.target('forester');
  resort.felledSince = 25_000;
  play(s, 1);
  say(c.felled > 2.3 && says(c, 'forester', 'hectares of forest felled') && c.target('forester') <= g2 - 4, `2.5 hectares felled in a day: the forester’s goodwill heads from ${Math.round(g2)} to ${Math.round(c.target('forester'))}`);
  // a house bought out
  const i1 = c.target('innkeepers');
  resort.boughtSince = 1;
  play(s, 1);
  say(says(c, 'innkeepers', 'bought out') && says(c, 'families', 'sold to the resort') && c.target('innkeepers') <= i1 - 4, 'a villager’s house bought out: the innkeepers and the old families hold it against the resort');
  // goodwill moves towards its reasons, not at once
  const gap = SEAT_ORDER.map((id) => Math.abs(c.target(id) - c.goodwill[id]));
  const g0 = { ...c.goodwill };
  play(s, 1);
  say(SEAT_ORDER.every((id) => Math.abs(c.goodwill[id] - g0[id]) <= 2.51) && SEAT_ORDER.some((id, k) => gap[k] > 2.5), 'goodwill follows its reasons by two and a half points a day at most');
  setAll(c, 70);
  const warm = c.visitorsFactor;
  setAll(c, 30);
  const cold = c.visitorsFactor;
  setAll(c, 50);
  say(warm === 1.03 && cold === 0.95 && c.visitorsFactor === 1, 'a valley that speaks well of the resort brings 3 in 100 more; one with placards at the road keeps 5 in 100 away');
}

console.log('— what they ask —');
{
  const { resort, s, c, news } = fresh();
  // on its own: who comes, and how often
  const seen: string[] = [];
  for (let d = 0; d < 12; d++) {
    play(s, 1);
    for (const a of c.asks) if (a.asked === s.clock.day) seen.push(`day ${a.asked}: ${SEATS[a.seat].short.toLowerCase()}, ${a.title.toLowerCase()}`);
  }
  note(seen.join('; ') || 'nobody came');
  say(seen.length >= 1 && seen.length <= 5, `${seen.length} ${seen.length === 1 ? 'request' : 'requests'} in twelve days`);
  say(news.some((n) => /\bask(s)?: /.test(n) && n.includes('within three days')), 'each is announced, with the days there are to answer');
  say(c.asks.length <= 2, 'never more than two lie open');
  const lapsed = SEAT_ORDER.filter((id) => says(c, id, 'never answered'));
  say(lapsed.length >= 1, `left lying for three days, a request is remembered: ${lapsed.map((id) => SEATS[id].short.toLowerCase()).join(', ')}`);

  // done at once, and paid for
  c.asks = [];
  c.promises = [];
  const day = s.clock.day;
  const before = s.economy.today.cost.parish ?? 0;
  const f0 = c.target('farmers');
  const fence = table(c, s, 'fence', 'farmers', { pay: 9000 });
  const word = c.grant(fence.key);
  say((s.economy.today.cost.parish ?? 0) - before === 9000 && c.asks.length === 0 && c.target('farmers') >= f0 + 7.5 && says(c, 'farmers', 'asked for and given'), `granted and paid: ${money(9000)} for the parish, the farmers ${Math.round(f0)} → ${Math.round(c.target('farmers'))} (“${word}”)`);
  // refused
  const y0 = c.target('young');
  c.refuse(table(c, s, 'park', 'young').key);
  say(c.target('young') <= y0 - 3.5 && says(c, 'young', 'refused'), `refused: the young ${Math.round(y0)} → ${Math.round(c.target('young'))}`);
  // promised and kept
  s.manage.setLocals(false);
  const y1 = c.target('young');
  const pass = table(c, s, 'locals', 'young', { due: day + 4 });
  c.vow(pass.key);
  say(c.promises.length === 1 && c.asks.length === 0 && c.target('young') > y1 + 2 && says(c, 'young', 'a promise:'), 'promised: taken off the table, and believed for now');
  play(s, 1);
  say(c.promises.length === 1, 'the next morning it still stands');
  s.manage.setLocals(true);
  play(s, 1);
  say(c.promises.length === 0 && says(c, 'young', 'a promise kept') && news.some((n) => n.startsWith('A promise kept')), 'the pass is offered: the promise is kept, and remembered');
  // promised and broken
  resort.setTransport({ buses: 0 });
  const i0 = c.target('innkeepers');
  const o0 = c.target('forester');
  c.vow(table(c, s, 'bus', 'innkeepers', { due: s.clock.day + 1 }).key);
  play(s, 3);
  say(c.promises.length === 0 && says(c, 'innkeepers', 'a promise broken') && says(c, 'forester', 'broke its word to another seat') && news.some((n) => n.startsWith('A promise broken')), 'a ski bus promised and not put on: broken');
  say(c.target('innkeepers') <= i0 - 9 && c.target('forester') <= o0 - 2, `the innkeepers ${Math.round(i0)} → ${Math.round(c.target('innkeepers'))}; the others notice (the forester ${Math.round(o0)} → ${Math.round(c.target('forester'))})`);
  resort.setTransport({ buses: 1 });
  // a promise that is kept by not doing something
  const food = resort.buildings.filter((b) => !b.owner && ['kiosk', 'hut', 'restaurant'].includes(b.kind)).length;
  c.vow(table(c, s, 'nohut', 'innkeepers', { due: s.clock.day + 2, base: food }).key);
  play(s, 1);
  say(c.promises.some((v) => v.kind === 'nohut'), 'no new hut this winter, promised: it holds while none is built');
  const hut = put(resort, 'kiosk', world.village.x, world.village.z);
  play(s, 1);
  if (hut) say(!c.promises.some((v) => v.kind === 'nohut') && c.reasons('innkeepers').filter((r) => r.text.includes('a promise broken')).length >= 2, 'a kiosk goes up all the same: broken the next morning');
  else {
    note('no place for a kiosk was found');
    c.promises = c.promises.filter((v) => v.kind !== 'nohut');
  }
  if (hut) resort.removeBuilding(hut.id, false);
  c.vow(table(c, s, 'nohut', 'innkeepers', { due: s.clock.day + 1, base: food }).key);
  play(s, 3);
  say(!c.promises.some((v) => v.kind === 'nohut') && says(c, 'innkeepers', 'a promise kept'), 'held to its day, it is kept');
}

console.log('— motions and the vote —');
{
  const { resort, s, c, news } = fresh();
  setAll(c, 50);
  const all = c.motions();
  note(all.map((m) => `${m.title} [${SEAT_ORDER.map((id) => c.forecast(m, { gift: 0, promised: [], lean: false }).seats[id].vote[0]).join('')}]`).join('; '));
  say(all.filter((m) => m.kind === 'open').length === c.parcels.length && all.some((m) => m.id === 'rent') && all.some((m) => m.id === 'fest') && all.every((m) => !m.why), `${all.length} motions can be put: one for each piece of closed land, the rent, a festival${all.some((m) => m.id === 'bus') ? ', the ski bus' : ''}`);
  say(!all.some((m) => m.id === 'late'), 'late hours for the bars is not offered while there is no bar');
  // nothing passes by itself that is worth having, at neutral goodwill
  const easy = all.filter((m) => c.forecast(m, { gift: 0, promised: [], lean: false }).yes >= 3).map((m) => m.title);
  note(`carried without effort while every seat is neutral: ${easy.join('; ') || 'none'}`);
  say(easy.length <= 1, 'at most one of them would pass with nothing behind it');
  // what can be put behind a motion
  const m = all.find((x) => x.id === 'rent')!;
  const plain = c.forecast(m, { gift: 0, promised: [], lean: false });
  const gift = c.forecast(m, { gift: 2, promised: [], lean: false });
  const vowed = c.forecast(m, { gift: 0, promised: ['farmers'], lean: false });
  const leant = c.forecast(m, { gift: 0, promised: [], lean: true }, 4);
  say(SEAT_ORDER.every((id) => Math.abs(gift.seats[id].score - plain.seats[id].score - GIFT_SWAY[2]) < 1e-9), `a gift of ${money(GIFTS[2])} moves every seat by ${GIFT_SWAY[2]}`);
  say(Math.abs(vowed.seats.farmers.score - plain.seats.farmers.score - PROMISE_SWAY) < 1e-9 && vowed.seats.young.score === plain.seats.young.score, `a promise moves the seat it is made to by ${PROMISE_SWAY}, and no other`);
  say(SEAT_ORDER.every((id) => Math.abs(leant.seats[id].score - plain.seats[id].score - 4 * LEAN_SWAY) < 1e-9), `a weight of 4 leant on it moves every seat by ${(4 * LEAN_SWAY).toFixed(1)}`);
  say(plain.seats.farmers.vote === 'against' && gift.seats.farmers.vote === 'against', 'the farmers are not bought for a lower rent');

  // put, with a gift; one at a time; taken back
  const cash = s.economy.cash;
  const why = c.move('fest', { gift: 1, promised: [], lean: false });
  say(why === '' && c.pending?.id === 'fest' && c.pending.sits === 8 && Math.abs(cash - s.economy.cash - GIFTS[1]) < 0.01, `a motion put on day ${s.clock.day} with ${money(GIFTS[1])} for the parish: it is voted on day 8, a Monday (${dayInfo(8).weekday})`);
  say(c.move('rent', { gift: 0, promised: [], lean: false }).includes('One motion at a time') && c.motions().every((x) => x.why), 'one motion at a time');
  c.withdraw();
  say(c.pending === null && Math.abs(cash - s.economy.cash - GIFTS[1]) < 0.01 && says(c, 'forester', 'for the parish'), 'withdrawn: the gift stays given, and is remembered');

  // carried on Monday: land opened
  setAll(c, 82);
  const p = c.parcels[0];
  c.move(`open:${p.id}`, { gift: 0, promised: [], lean: false });
  play(s, 6);
  say(c.pending !== null && !p.open && closed(resort.planBuilding('kiosk', p.x, p.z).issues), 'on Sunday night it is still before the council, and the land still closed');
  setAll(c, 82);
  play(s, 1);
  say(s.clock.day === 8 && c.pending === null && p.open && !closed(resort.planBuilding('kiosk', p.x, p.z).issues) && c.results[0]?.text.includes('carried'), `Monday morning: ${c.results[0]?.text}`);
  say(news.some((n) => n.startsWith('The council has voted')) && !c.motions().some((x) => x.id === `open:${p.id}`), 'the owner is told, and the motion is gone from the list');
  if (p.kind === 'forest') say(says(c, 'forester', 'is open to building'), 'the forester holds the opened Bannwald against the resort from now on');

  // voted down: not again for a while
  setAll(c, 18);
  c.move('rent', { gift: 0, promised: [], lean: false });
  vote(c);
  const again = c.motions().find((x) => x.id === 'rent')!;
  say(c.rent === 1 && c.results[0].text.includes('voted down') && again.why.includes('Voted down') && c.move('rent', { gift: 0, promised: [], lean: false }) !== '', `voted down: ${c.results[0].text}. ${again.why}`);
  // carried: the rent
  setAll(c, 95);
  c.move('fest', { gift: 0, promised: [], lean: false });
  const paid0 = s.economy.today.cost.parish ?? 0;
  vote(c);
  let sat = s.clock.day;
  while (!dayInfo(sat).weekend) sat++;
  say(c.fest === sat && (s.economy.today.cost.parish ?? 0) - paid0 === FEST_COST, `a festival carried: ${money(FEST_COST)} paid, held on ${dayInfo(sat).weekday}, day ${sat}`);
  play(s, sat - s.clock.day);
  say(Math.abs(c.visitorsFactor / (c.mean >= 68 ? 1.03 : c.mean <= 32 ? 0.95 : 1) - (1 + FEST_PULL)) < 1e-9 && news.some((n) => n.startsWith('The village festival is today')), `on the day, ${Math.round(FEST_PULL * 100)} in 100 more think of coming`);
  play(s, 1);
  say(says(c, 'young', 'the village festival') && says(c, 'families', 'past midnight') && c.visitorsFactor <= 1.03, 'the day after, the young and the innkeepers remember it well, the old families less so');

  // a promise made with a motion
  c.asks = [];
  c.promises = [];
  setAll(c, 50);
  s.manage.setLocals(false);
  table(c, s, 'locals', 'young', { due: s.clock.day + 5 });
  const with0 = c.forecast(c.motions().find((x) => x.id === 'rent' || x.kind === 'open')!, { gift: 0, promised: [], lean: false });
  const target = c.motions().find((x) => !x.why)!;
  c.move(target.id, { gift: 0, promised: ['young', 'forester'], lean: false });
  say(c.pending?.promised.join() === 'young' && c.promises.some((v) => v.kind === 'locals') && c.asks.length === 0 && with0.yes >= 0, 'a promise made with a motion becomes a promise like any other; one that nobody asked for is not counted');
  c.withdraw();
}

console.log('— the investor’s weight —');
{
  const { s, c, news } = fresh();
  setAll(c, 50);
  say(c.weight === 0 && c.canPledge, 'nothing built this year: no weight');
  s.economy.cash += 2_000_000;
  s.economy.build(310_000);
  say(c.weight === 2, `${money(310_000)} built: a weight of ${c.weight}`);
  s.economy.build(600_000);
  say(c.weight === 3, 'building counts for three at most');
  say(c.givePledge(2) && c.weight === 5 && !c.canPledge && c.pledge?.due === s.clock.day + PLEDGE_DAYS, `a pledge of ${money(PLEDGES[2])} within ${PLEDGE_DAYS} days: weight ${c.weight} at once`);
  say(c.pledgeBuilt === 0, 'what was built before the pledge does not count towards it');
  // leaning
  const m = c.motions().find((x) => x.id === 'rent')!;
  const lean = c.forecast(m, { gift: 0, promised: [], lean: true });
  note(`the lower rent with a weight of 5 leant on it: ${SEAT_ORDER.map((id) => `${SEATS[id].short.toLowerCase()} ${lean.seats[id].vote}`).join(', ')}`);
  say(lean.yes >= 3 && c.forecast(m, { gift: 0, promised: [], lean: false }).yes < 3, 'leant on with full weight, a motion that would fail is carried');
  c.move('rent', { gift: 0, promised: [], lean: true });
  say(c.leans === 1 && c.pending?.lean === true && !c.pending.referendum, 'leant on once');
  vote(c);
  say(c.rent === 0 && SEAT_ORDER.some((id) => says(c, id, 'outvoted')), `${c.results[0].text}; those outvoted mind it`);
  c.move('fest', { gift: 0, promised: [], lean: true });
  vote(c);
  say(c.leans === LEANS_MOST, `leant on ${c.leans} times`);
  // the third time the valley votes
  const third = c.motions().find((x) => !x.why && x.kind === 'open') ?? c.motions().find((x) => !x.why)!;
  say(c.forecast(third, { gift: 0, promised: [], lean: true }).referendum && !c.forecast(third, { gift: 0, promised: [], lean: false }).referendum, 'a third time, the forecast says the valley will vote itself');
  c.move(third.id, { gift: 0, promised: [], lean: true });
  say(c.pending?.referendum === true && news.some((n) => n.includes('The whole valley votes')), 'and so it is announced');
  vote(c);
  say(c.results[0].text.includes('the valley voted') && c.leans === 1, `${c.results[0].text}`);
  // the pledge, made good
  s.economy.build(PLEDGES[2] + 1000);
  play(s, 1);
  say(c.pledge === null && news.some((n) => n.startsWith('The pledge is made good')) && says(c, 'young', 'built what it pledged') && c.canPledge, 'the pledge is built: made good, and another would be believed');
  // and one that is not
  c.givePledge(1);
  play(s, PLEDGE_DAYS);
  say(c.pledge !== null, 'on its last day a pledge still stands');
  const t0 = Object.fromEntries(SEAT_ORDER.map((id) => [id, c.target(id)])) as Record<SeatId, number>;
  play(s, 1);
  say(c.pledge === null && news.some((n) => n.includes('was not kept')) && !c.canPledge && c.pledgeBan === s.clock.day + YEAR_DAYS, `a pledge not kept: nobody takes the resort’s word until day ${c.pledgeBan}`);
  say(SEAT_ORDER.every((id) => says(c, id, 'not kept')) && SEAT_ORDER.every((id) => c.target(id) <= t0[id] - 8 || c.target(id) <= 3.01), `and every seat holds it against the resort: ${SEAT_ORDER.map((id) => `${SEATS[id].short.toLowerCase()} ${Math.round(t0[id])} → ${Math.round(c.target(id))}`).join(', ')}`);
  say(!c.givePledge(1), 'a new pledge is not taken');
}

console.log('— what a carried motion does —');
{
  const { resort, s, c } = fresh();
  say(resort.busLine() !== null || !c.motions().some((x) => x.id === 'bus'), 'the parish is not asked to share a bus that has no line to drive');
  // a second way in, so that the ski bus has a line
  const road = world.road;
  for (let q = 0; q < road.length - 4 && !resort.busLine(); q += 6) {
    if (Math.hypot(road[q] - world.village.x, road[q + 1] - world.village.z) < 500) continue;
    const nx = road[q + 2] - road[q];
    const nz = road[q + 3] - road[q + 1];
    const l = Math.hypot(nx, nz) || 1;
    for (const off of [55, -55, 75, -75]) {
      const plan = resort.planBuilding('parking', road[q] - (nz / l) * off, road[q + 1] + (nx / l) * off);
      if (plan.issues.length) continue;
      resort.addBuilding(plan);
      break;
    }
  }
  if (resort.busLine()) {
    say(says(c, 'innkeepers', 'the ski bus brings people'), 'a car park out by the road and a bus between it and the village: the innkeepers count it for the resort');
    play(s, 1);
    const full = s.economy.days[s.economy.days.length - 1].cost.transport ?? 0;
    setAll(c, 95);
    c.move('bus', { gift: 0, promised: [], lean: false });
    vote(c);
    say(c.busUntil === s.clock.day + YEAR_DAYS && s.economy.busShare === BUS_SHARE && !c.motions().some((x) => x.id === 'bus'), 'the parish takes half of the ski bus for a year');
    play(s, 1);
    const half = s.economy.days[s.economy.days.length - 1].cost.transport ?? 0;
    if (resort.lifts.length) say(full > 0 && Math.abs(half / full - (1 - BUS_SHARE)) < 0.02, `the bus cost ${money(full)} a day, now ${money(half)}`);
    else note('no lift turns, so no bus drives');
    c.setOn(false);
    say(s.economy.busShare === 0, 'dismissed, the council shares nothing');
    c.setOn(true);
    say(s.economy.busShare === BUS_SHARE, 'called again, what it decided stands');
  } else note('no ski bus runs here');
  const bar = put(resort, 'apres', world.village.x, world.village.z);
  if (bar) {
    setAll(c, 95);
    say(c.motions().some((x) => x.id === 'late'), 'with a bar in the valley, late hours can be asked for');
    const f0 = c.target('families');
    c.move('late', { gift: 0, promised: [], lean: false });
    vote(c);
    say(c.late && s.economy.lateBars === LATE_BARS && c.target('families') <= f0 - 3.5 && says(c, 'young', 'open late'), `the bars stay open until two: they take ${Math.round(LATE_BARS * 100)} in 100 more, and the old families lie awake`);
    c.endLate();
    say(!c.late && s.economy.lateBars === 0 && says(c, 'families', 'close at midnight again'), 'back to midnight is the owner’s own to decide');
  } else note('no place for a bar was found');
}

console.log('— saved and loaded —');
{
  const { resort, s, c } = fresh();
  play(s, 2);
  s.economy.cash += 500_000;
  s.economy.build(200_000);
  c.raiseRent();
  c.givePledge(1);
  if (c.parcels[1]) c.parcels[1].open = true;
  table(c, s, 'fence', 'farmers', { pay: 9000 });
  c.vow(table(c, s, 'locals', 'young', { due: s.clock.day + 5 }).key);
  setAll(c, 95);
  c.move('fest', { gift: 0, promised: [], lean: true });
  vote(c);
  setAll(c, 57);
  c.goodwill.forester = 31.5;
  c.move(c.motions().find((x) => !x.why)!.id, { gift: 1, promised: [], lean: true });
  c.apply();
  const data = JSON.parse(JSON.stringify({ resort: resort.serialize(), session: s.serialize() }));
  const w2 = generateWorld(seed);
  const r2 = new Resort(w2, scatterWorld(w2).forestDensity);
  r2.restore(data.resort);
  const s2 = new Session(r2, seed);
  s2.restore(data.session);
  const d = s2.council;
  say(d.on && JSON.stringify(d.parcels) === JSON.stringify(c.parcels) && d.rent === c.rent, `the council sits, ${d.parcels.filter((p) => !p.open).length} of ${d.parcels.length} pieces closed, the rent at ${money(RENT[d.rent])}`);
  say(SEAT_ORDER.every((id) => Math.abs(d.goodwill[id] - c.goodwill[id]) < 0.01) && SEAT_ORDER.every((id) => Math.abs(d.target(id) - c.target(id)) < 0.05), `goodwill and what is remembered (${will(d)})`);
  say(JSON.stringify(d.asks) === JSON.stringify(c.asks) && JSON.stringify(d.promises) === JSON.stringify(c.promises), `${d.asks.length} request and ${d.promises.length} promise`);
  say(JSON.stringify(d.pending) === JSON.stringify(c.pending) && d.leans === c.leans && JSON.stringify(d.pledge) === JSON.stringify(c.pledge) && d.fest === c.fest && JSON.stringify(d.results) === JSON.stringify(c.results), `the motion before the council, ${d.leans} leanings, the pledge, the festival on day ${d.fest}, ${d.results.length} vote`);
  const p = d.parcels.find((x) => !x.open);
  say(!p || closed(r2.planBuilding('kiosk', p.x, p.z).issues), 'closed land is closed in the loaded game');
  say(d.weight === c.weight && Math.abs(d.pledgeBuilt - c.pledgeBuilt) < 0.01, `a weight of ${d.weight}`);
  // an old save, from before there was a council
  delete data.session.council;
  const r3 = new Resort(generateWorld(seed), density);
  r3.restore(data.resort);
  const s3 = new Session(r3, seed);
  s3.restore(data.session);
  say(!s3.council.on && r3.reserved === null && s3.council.parcels.length === 0, 'a save from before the council loads with none');
}

if (built) {
  console.log('— a winter with the council —');
  const run = (answer: 'nothing' | 'everything') => {
    const { s, c } = fresh();
    let asked = 0;
    let granted = 0;
    const start = c.mean;
    for (let d = 0; d < WINTER_DAYS; d++) {
      play(s, 1);
      for (const a of [...c.asks]) {
        if (a.asked === s.clock.day) asked++;
        if (answer !== 'everything') continue;
        if (a.doable) {
          c.grant(a.key);
          granted++;
        } else if (a.due > 0) c.vow(a.key);
      }
    }
    return { s, c, asked, granted, start };
  };
  const cold = run('nothing');
  const kind = run('everything');
  const visitors = (s: Session) => s.economy.days.reduce((a, d) => a + d.visitors, 0);
  note(`nothing answered: ${cold.asked} requests; ${will(cold.c)}; rent ${money(cost(cold.s, 'rent'))}; ${visitors(cold.s).toLocaleString('en')} visitors`);
  note(`everything given: ${kind.asked} requests, ${kind.granted} granted; ${will(kind.c)}; rent ${money(cost(kind.s, 'rent'))}, the parish ${money(cost(kind.s, 'parish'))}; ${visitors(kind.s).toLocaleString('en')} visitors`);
  say(cold.asked >= 3 && cold.asked <= 8, `${cold.asked} requests in a winter of ${WINTER_DAYS} days`);
  say(kind.c.mean > cold.c.mean + 3, `answering them is worth it: the valley at ${Math.round(kind.c.mean)} against ${Math.round(cold.c.mean)} (it began at ${Math.round(cold.start)})`);
  say(cold.c.mean > 25 && kind.c.mean < 85, 'neither a winter of silence nor one of giving settles the matter for good');
  const rent = cost(cold.s, 'rent');
  const income = cold.s.economy.days.reduce((a, d) => a + Object.values(d.inc).reduce((x, y) => x + y, 0), 0);
  say(rent > 0 && rent < income * 0.05, `the rent is ${money(rent)} of ${money(income)} taken in the winter: felt, not ruinous`);

  console.log('— a run left to the cows —');
  {
    // promised in winter: nothing is asked of it until it is summer
    const { resort, s, c } = fresh();
    const run = resort.runs.find((r) => !r.trail)!;
    c.vow(table(c, s, 'rest', 'farmers', { due: WINTER_DAYS + 6, runId: run.id }).key);
    play(s, 3);
    say(c.promises.some((v) => v.kind === 'rest') && run.summerUse !== 'rest', `${run.name} promised to the cows in winter: nothing is asked of it before the summer`);
  }
  {
    // in summer it has to be at rest, and stay so
    const { s, c } = cold;
    const resort = (c as unknown as { resort: Resort }).resort;
    const pistes = resort.runs.filter((r) => !r.trail);
    c.asks = [];
    c.promises = [];
    say(!s.clock.winter && s.clock.dayOfSeason === 1, `it is summer (day ${s.clock.day})`);
    const a = pistes[0];
    const b = pistes[1] ?? pistes[0];
    const due = s.clock.day + 4;
    c.vow(table(c, s, 'rest', 'farmers', { due, runId: a.id }).key);
    const word = c.grant(table(c, s, 'grouse', 'forester', { due, runId: b.id }).key);
    say(b.summerUse === 'rest' && c.promises.length === 2 && word.includes('held to'), `${b.name} rested at once for the grouse (“${word}”); ${a.name} promised to the cows and left as it was`);
    play(s, 1);
    say(c.promises.length === 2, 'the morning after the word was given, both still stand');
    play(s, 2);
    say(!c.promises.some((v) => v.kind === 'rest') && says(c, 'farmers', 'a promise broken') && c.promises.some((v) => v.kind === 'grouse'), `${a.name} is still walked on: the promise to the farmers is broken; the one to the forester holds`);
    play(s, 3);
    say(c.promises.length === 0 && says(c, 'forester', 'a promise kept') && says(c, 'forester', 'left in peace'), 'held until its day, the forester’s is kept');
  }
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
