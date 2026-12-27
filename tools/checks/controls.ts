import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { GuestState, queueLanes } from '../../src/sim/people';
import { groomDue } from '../../src/sim/grooming';
import { RENTAL_ID } from '../../src/sim/economy';

// The switches of a resort, and two things about people on foot and in a queue:
// 1. People walk straight to where they are going: nobody is sent by way of a lift station to a
//    terrace that stands beside it. A bar is put by the first lift's foot for it.
// 2. A queue stands as many abreast as the chair seats, and no two people on one spot.
// 3. A run shut by hand in the middle of the day: nobody is fetched by the patrol, nobody new is
//    sent down it, and it opens again. All runs shut: the mountain empties without a rescue.
// 4. Grooming by need: a run set to 80 % is left alone while it is above that and done when it is below.
// 5. What each lift and building has brought in adds up to the day's passes, and is saved.
// 6. The rental takes nothing while it is shut, and nothing in summer.
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const forest = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

const resort = new Resort(world, forest);
resort.buildStarter();
const s = new Session(resort, seed);
s.fitFleet();
const news: string[] = [];
s.news = (t) => news.push(t);
s.economy.news = (t) => news.push(t);
const p = s.people;

// a bar by the foot of the first lift, where it will be linked to the station
const first = resort.lifts[0];
let bar = null;
for (let ring = 30; ring <= 90 && !bar; ring += 10) {
  for (let a = 0; a < 6.28 && !bar; a += 0.3) {
    const plan = resort.planBuilding('apres', first.base.x + Math.cos(a) * ring, first.base.z + Math.sin(a) * ring);
    if (!plan.issues.length && plan.liftId === first.id) bar = resort.addBuilding(plan);
  }
}
say(!!bar, bar ? `a bar stands ${Math.round(Math.hypot(bar.x - first.base.x, bar.z - first.base.z))} m from the foot of ${first.name}` : 'no place found for a bar by the first lift');
s.economy.open('rental');

// --- 1 and 2: a day of watching how people walk and queue
s.clock.speed = 1;
let walkers = 0;
let legs = 0;
let turned = 0;
let stacked = 0;
let widest = 0;
const last = new Map<number, { x: number; z: number; dx: number; dz: number; state: number; ticks: number }>();
while (!(s.clock.day === 2 && s.clock.hour >= 16)) {
  s.step(2);
  if (s.clock.day !== 2) continue;
  for (const g of p.guests) {
    const was = last.get(g.id);
    if (g.state === GuestState.Walk) {
      walkers++;
      // a walk still to come after this one means being sent from post to post
      if (g.path.length && g.path[g.path.length - 1].kind === 'walk') legs++;
    }
    // someone who walks to a place and at once walks back the way they came has been sent round by a post
    const dx = was ? g.x - was.x : 0;
    const dz = was ? g.z - was.z : 0;
    const moved = Math.hypot(dx, dz);
    // (two looks back, so that the last metres on skis before a walk do not count as walking)
    if (g.state === GuestState.Walk && was && was.ticks >= 2 && moved > 1 && moved < 15 && Math.hypot(was.dx, was.dz) > 1 && Math.hypot(was.dx, was.dz) < 15 && (dx * was.dx + dz * was.dz) / (moved * Math.hypot(was.dx, was.dz)) < -0.5) turned++;
    last.set(g.id, { x: g.x, z: g.z, dx, dz, state: g.state, ticks: g.state === GuestState.Walk ? (was?.ticks ?? 0) + 1 : 0 });
  }
  for (const lr of p.lifts.values()) {
    const q = lr.qUp[0];
    if (q.length < 2) continue;
    const seen = new Set<string>();
    const P = { x: 0, z: 0, hx: 0, hz: 1 };
    for (let i = 0; i < Math.min(q.length, 600); i++) {
      p.slotPos(lr, 0, false, i, P);
      const k = `${P.x.toFixed(1)},${P.z.toFixed(1)}`;
      if (seen.has(k)) stacked++;
      seen.add(k);
    }
    widest = Math.max(widest, q.length);
  }
}
say(legs === 0, `${walkers} sightings of someone on foot or poling along: ${legs} with a second leg still to walk`);
say(turned === 0, `${turned} about-turns in mid-walk`);
say(stacked === 0, `the longest queue was ${widest}: ${stacked} people stood on a spot already taken`);
say(queueLanes('chair6') === 6 && queueLanes('chair4') === 4 && queueLanes('chair') === 3 && queueLanes('drag') === 2 && queueLanes('gondola') === 5, `abreast in the queue: drag ${queueLanes('drag')}, chair ${queueLanes('chair')}, four-seater ${queueLanes('chair4')}, six-seater ${queueLanes('chair6')}, gondola ${queueLanes('gondola')}`);
const sold = s.economy.sales.get(bar?.id ?? -1);
console.log(`     the bar sold ${sold?.n ?? 0} drinks that day`);

// --- 3: shut a run by hand at eleven
while (!(s.clock.day === 3 && s.clock.hour >= 11)) s.step(2);
const busiest = resort.runs.slice().sort((a, b) => (p.runToday.get(b.id) ?? 0) - (p.runToday.get(a.id) ?? 0))[0];
const before = p.today.rescued;
resort.setRunClosed(busiest.id, true);
// give those already on it time to come off, then count who still starts down it
while (s.clock.hour < 11.75) s.step(2);
const at = p.runToday.get(busiest.id) ?? 0;
while (s.clock.hour < 14) s.step(2);
const after = (p.runToday.get(busiest.id) ?? 0) - at;
say(p.today.rescued - before === 0, `${busiest.name} shut at eleven with ${p.guests.length} people about: ${p.today.rescued - before} fetched by the patrol`);
say(after <= 3, `${after} descents of it between a quarter to twelve and two (the other runs: ${resort.runs.filter((r) => r !== busiest).map((r) => `${r.name} ${p.runToday.get(r.id) ?? 0}`).join(', ')})`);
resort.setRunClosed(busiest.id, false);
while (s.clock.hour < 15.5) s.step(2);
const again = (p.runToday.get(busiest.id) ?? 0) - at - after;
say(again > 5, `opened again at two: ${again} descents by half past three`);
// every run shut at once on the next day
while (!(s.clock.day === 4 && s.clock.hour >= 11)) s.step(2);
const b4 = p.today.rescued;
const there = p.guests.length;
for (const r of resort.runs) resort.setRunClosed(r.id, true);
s.step(2);
const expected = p.expected;
while (s.clock.hour < 13.5) s.step(2);
say(p.today.rescued - b4 === 0, `all ${resort.runs.length} runs shut at eleven with ${there} people about: ${p.today.rescued - b4} fetched, ${p.guests.length} still about at half past one`);
say(expected < 1, `expected visitors with every run shut: ${Math.round(expected)}`);
for (const r of resort.runs) resort.setRunClosed(r.id, false);

// --- 4: grooming by need
const quiet = resort.runs[resort.runs.length - 1];
for (const r of resort.runs) resort.setRunGroom(r.id, true, 0.8);
quiet.surface = 0.93;
quiet.powder = 0;
const worn = resort.runs[0];
worn.surface = 0.55;
const plan = s.grooming.plan();
say(!groomDue(quiet) && !plan.runs.some((x) => x.run === quiet), `${quiet.name} at 93 % and set to 80 %: not on tonight's list`);
say(groomDue(worn) && plan.runs.some((x) => x.run === worn), `${worn.name} at 55 % and set to 80 %: on tonight's list (${plan.wanted.toFixed(1)} ha in all)`);
const nightly = (() => {
  for (const r of resort.runs) resort.setRunGroom(r.id, true, 1);
  const c = s.grooming.plan().cost;
  for (const r of resort.runs) resort.setRunGroom(r.id, true, 0.8);
  return c;
})();
console.log(`     tonight by need € ${Math.round(plan.cost)}, every night € ${Math.round(nightly)}`);
quiet.powder = 9;
say(groomDue(quiet), `${quiet.name} with 9 cm of fresh snow on it: on the list after all`);
quiet.powder = 0;

// --- 5: the ledgers
while (!(s.clock.day === 6 && s.clock.hour >= 7)) s.step(2);
const eco = s.economy;
const day5 = eco.days[eco.days.length - 1];
let liftsToday = 0;
for (const l of resort.lifts) {
  const led = eco.ledgers.get(l.id);
  liftsToday += led?.recent[led.recent.length - 1] ?? 0;
}
const passes = (day5.inc.passes ?? 0) + (day5.inc.summer ?? 0);
const liftCosts = (day5.cost.lifts ?? 0) + resort.lifts.reduce((a, l) => a + eco.costOf(l.id) * 0.0012, 0);
say(Math.abs(liftsToday - (passes - liftCosts)) < passes * 0.05 + 200, `day 5: the lifts' ledgers took € ${Math.round(liftsToday)}; passes € ${Math.round(passes)} less their running € ${Math.round(liftCosts)} is € ${Math.round(passes - liftCosts)}`);
for (const l of resort.lifts) {
  const pb = eco.payback(l.id);
  console.log(`     ${l.name}: € ${Math.round(pb.net)} of € ${Math.round(pb.cost)}, € ${Math.round(pb.perDay)} a day${pb.paidDay ? `, paid on day ${pb.paidDay}` : ''}`);
}
if (bar) {
  const pb = eco.payback(bar.id);
  console.log(`     ${bar.name} (${BUILDING_TYPES[bar.kind].name}): € ${Math.round(pb.net)} of € ${Math.round(pb.cost)}, € ${Math.round(pb.perDay)} a day`);
}
const rent = eco.payback(RENTAL_ID);
console.log(`     ski rental: € ${Math.round(rent.net)} of € ${Math.round(rent.cost)}, € ${Math.round(rent.perDay)} a day${rent.paidDay ? `, paid on day ${rent.paidDay}` : ''}`);
const paidNews = news.filter((t) => t.includes('paid for itself'));
say(!rent.paidDay || paidNews.some((t) => t.startsWith('The ski rental')), `said when something had paid for itself: ${paidNews.length ? paidNews.map((t) => `"${t}"`).join('; ') : 'nothing has yet'}`);
const saved = JSON.parse(JSON.stringify(eco.serialize()));
const net0 = eco.payback(resort.lifts[0].id).net;
eco.ledgers.clear();
eco.restore(saved);
say(Math.abs(eco.payback(resort.lifts[0].id).net - net0) < 1, `saved and loaded: ${resort.lifts[0].name} still stands at € ${Math.round(eco.payback(resort.lifts[0].id).net)}`);

// --- 6: the rental shut for a day, then the summer
eco.rentalOpen = false;
while (!(s.clock.day === 7 && s.clock.hour >= 7)) s.step(2);
const shutDay = eco.days[eco.days.length - 1];
say((shutDay.inc.rental ?? 0) === 0 && (shutDay.cost.shops ?? 0) === 0, `rental shut for a day: took € ${Math.round(shutDay.inc.rental ?? 0)}, cost € ${Math.round(shutDay.cost.shops ?? 0)}`);
eco.rentalOpen = true;
say(!eco.trading('rental') === !s.clock.winter && eco.trading('rental'), `open again: trading ${eco.trading('rental')}`);

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
