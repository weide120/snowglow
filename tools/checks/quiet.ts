import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Lift, Resort } from '../../src/sim/resort';
import { LIFT_TYPES, PACES, liftCapacity, onSnow } from '../../src/sim/liftTypes';
import { Session } from '../../src/game/session';

// A day when nothing is skied: the lifts go by their queues.
// 1. A quiet summer day: a chairlift set to Full turns with a third of its chairs, costs less
//    than at the pace on its card, and nobody waits long for it. With the rule "As set" it stays
//    at Full and costs what Full costs: no day is charged for chairs that are not on the rope.
// 2. A crowd on foot: a lift set to A third brings its chairs out for the queue; held to its
//    card it leaves people standing.
// 3. The day something is skied again each lift is back at the pace on its card within minutes,
//    and its queue no longer moves it. The rule thrown to "As set" does the same at once.
// 4. A drag lift has no pace. The rule and the pace a lift is turning at are kept in the save;
//    an older save loads with the usual rule.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

const make = (): { resort: Resort; forest: Float32Array } => {
  const world = generateWorld(seed);
  const forest = scatterWorld(world).forestDensity;
  const resort = new Resort(world, forest);
  resort.buildStarter();
  return { resort, forest };
};
/** The same mountain with nothing on it: what a save is loaded into. */
const bare = (): Resort => {
  const world = generateWorld(seed);
  return new Resort(world, scatterWorld(world).forestDensity);
};
{
  const { resort } = make();
  if (!resort.lifts.some((l) => !onSnow(l.type)) || !resort.runs.length) {
    console.log(`seed ${seed}: no chairlift or gondola in the starter; nothing to check`);
    process.exit(0);
  }
}

interface Day {
  at: Record<string, number>;
  total: number;
  cost: number;
  worst: number;
  mean: number;
  rides: number;
  visitors: number;
  mood: number;
  lift: Lift;
  resort: Resort;
  s: Session;
}

/** The first day of summer on the starter (a fine one): the rule, the pace on the chairlift's card, and how many times the usual crowd comes on foot. */
const summerDay = (quiet: 'queue' | 'set', pace: 'full' | 'half' | 'third' | 'auto', crowd = 1): Day => {
  const { resort } = make();
  const lift = resort.lifts.find((l) => !onSnow(l.type))!;
  resort.setLiftPace(lift.id, pace);
  resort.setRules({ quiet });
  const s = new Session(resort, seed);
  s.fitFleet();
  s.news = (() => {}) as typeof s.news;
  s.clock.speed = 1;
  s.jumpToSummer();
  if (crowd !== 1) {
    const eco = s.economy;
    const usual = eco.summerAcceptance.bind(eco);
    eco.summerAcceptance = (price?: number) => usual(price) * crowd;
  }
  const day = s.clock.day;
  const at: Record<string, number> = { full: 0, half: 0, third: 0 };
  let worst = 0;
  const lr0 = s.people.lifts.get(lift.id);
  let waitSum = 0;
  let waitN = 0;
  let rides = 0;
  while (s.clock.day === day && s.clock.hour < 17.5) {
    s.step(2);
    const lr = s.people.lifts.get(lift.id) ?? lr0;
    if (!lr) continue;
    if (s.clock.hour >= 8.5 && s.clock.hour < 16.9) {
      at[lift.paceNow] += 2;
      worst = Math.max(worst, lr.waitNow);
    }
    waitSum = lr.waitSum;
    waitN = lr.waitN;
    rides = lr.ridesToday;
  }
  const total = at.full + at.half + at.third;
  const cost = s.economy.today.cost.lifts ?? 0;
  while (s.clock.day === day) s.step(2);
  const y = s.people.history[s.people.history.length - 1];
  return { at, total, cost, worst, mean: waitN ? waitSum / waitN : 0, rides, visitors: y?.visitors ?? 0, mood: y?.mood ?? 0, lift, resort, s };
};
const pct = (v: number, of: number): string => `${Math.round((v / Math.max(1, of)) * 100)} %`;
const tell = (d: Day): string => `full ${pct(d.at.full, d.total)}, half ${pct(d.at.half, d.total)}, a third ${pct(d.at.third, d.total)}; turning cost € ${Math.round(d.cost)}; ${d.rides} rides, usual wait at worst ${Math.round(d.worst)} s, mean ${Math.round(d.mean)} s; ${d.visitors} visitors, mood ${Math.round(d.mood)}`;

console.log('— a quiet summer day —');
const byQueue = summerDay('queue', 'full');
const asSet = summerDay('set', 'full');
{
  const t = LIFT_TYPES[byQueue.lift.type];
  console.log(`     ${byQueue.lift.name} (${t.name}): ${liftCapacity(t, 'full')} an hour at full, ${liftCapacity(t, 'half')} at half, ${liftCapacity(t, 'third')} at a third`);
  console.log(`     by the queue: ${tell(byQueue)}`);
  console.log(`     as set:       ${tell(asSet)}`);
  say(byQueue.s.resort.summer && asSet.s.resort.summer, 'nothing is skied on either day');
  say(byQueue.at.third > byQueue.total * 0.5, `by the queue the lift turned with a third of its chairs for ${pct(byQueue.at.third, byQueue.total)} of the day`);
  say(byQueue.lift.pace === 'full', `its card still says ${PACES.full.name}`);
  say(asSet.at.full === asSet.total, 'with the rule "As set" it stayed at full all day');
  say(byQueue.cost < asSet.cost * 0.75, `and the day's turning cost ${pct(byQueue.cost, asSet.cost)} of the day at full`);
  say(byQueue.worst < 240, `nobody stood long for it: ${Math.round(byQueue.worst)} s at worst`);
  say(Math.abs(byQueue.visitors - asSet.visitors) <= asSet.visitors * 0.1 && byQueue.mood > asSet.mood - 3, `as many came and left as content: ${byQueue.visitors} visitors in a mood of ${Math.round(byQueue.mood)}, against ${asSet.visitors} in ${Math.round(asSet.mood)}`);
}

console.log('— a crowd on foot —');
{
  // (as many times the usual crowd as it takes to make people stand at a third of the chairs)
  let held: Day | null = null;
  let grown: Day | null = null;
  let times = 0;
  for (const k of [3, 4, 6]) {
    held = summerDay('set', 'third', k);
    times = k;
    if (held.worst > 300) break;
  }
  grown = summerDay('queue', 'third', times);
  console.log(`     ${times} times the usual crowd, the card at a third`);
  console.log(`     as set:       ${tell(held!)}`);
  console.log(`     by the queue: ${tell(grown)}`);
  say(held!.at.third === held!.total, 'held to its card it stayed at a third');
  say(held!.worst > 300, `and people stood ${Math.round(held!.worst)} s for it at worst`);
  say(grown.at.full + grown.at.half > 0, `by the queue it brought chairs out: full ${pct(grown.at.full, grown.total)}, half ${pct(grown.at.half, grown.total)} of the day`);
  say(grown.mean < held!.mean * 0.7, `the mean wait fell from ${Math.round(held!.mean)} s to ${Math.round(grown.mean)} s`);
  say(grown.rides > held!.rides, `and more rode: ${grown.rides} against ${held!.rides}`);
  say(grown.mood > held!.mood, `and they went home happier: mood ${Math.round(grown.mood)} against ${Math.round(held!.mood)}`);
}

console.log('— skiing again, and the rule thrown —');
{
  const d = byQueue;
  const { resort, s, lift } = d;
  // (the morning after: quiet, so by now it turns at a third)
  while (s.clock.hour < 10) s.step(2);
  say(lift.paceNow !== 'full' && resort.byQueue(lift), `next morning at ten it turns at ${PACES[lift.paceNow].name.toLowerCase()}, by its queue`);
  // the owner opens a run for skiing, whatever lies on it: something is skied
  const run = resort.runs[0];
  resort.setRunRule(run.id, 'ski');
  const t0 = s.clock.time;
  while (s.clock.time < t0 + 180) s.step(1);
  say(resort.skiing, `${run.name} is set to Open: something is skied`);
  say(lift.paceNow === 'full' && !resort.byQueue(lift), 'within three minutes the lift is back at full, the pace on its card');
  resort.stepPace(lift.id, 'third');
  say(lift.paceNow === 'full', 'and its queue no longer moves it');
  resort.setRunRule(run.id, 'auto');
  const t1 = s.clock.time;
  while (s.clock.time < t1 + 120) s.step(1);
  say(!resort.skiing && resort.byQueue(lift), 'the run back to By rule: nothing is skied, and the queue decides again');
  resort.stepPace(lift.id, 'third');
  say(lift.paceNow === 'third', 'a step down is taken');
  resort.setRules({ quiet: 'set' });
  say(lift.paceNow === 'full', 'the rule thrown to "As set": at full at once');
  resort.setRules({ quiet: 'queue' });
  const drag = resort.lifts.find((l) => onSnow(l.type));
  if (drag) say(!resort.byQueue(drag) && drag.paceNow === 'full', `${drag.name}, which pulls people up the snow, has no pace to change`);
}

console.log('— kept in the save —');
{
  const d = byQueue;
  const { resort, lift } = d;
  resort.stepPace(lift.id, 'third');
  const usual = resort.serialize();
  const savedLift = usual.lifts.find((l) => l.id === lift.id)!;
  say(usual.rules === undefined || (usual.rules as { quiet?: string }).quiet === undefined, 'the usual rule is not written into the save');
  say(savedLift.paceNow === 'third' && savedLift.pace === undefined, 'the pace it is turning at is: a third, under a card that says full');
  const again = bare();
  again.restore(JSON.parse(JSON.stringify(usual)));
  const l2 = again.lifts.find((l) => l.id === lift.id)!;
  say(again.rules.quiet === 'queue' && l2.pace === 'full' && l2.paceNow === 'third', 'loaded: the rule as usual, the card at full, the lift at a third');
  resort.setRules({ quiet: 'set' });
  const set = resort.serialize();
  say((set.rules as { quiet?: string } | undefined)?.quiet === 'set', 'the rule "As set" is written');
  const third = bare();
  third.restore(JSON.parse(JSON.stringify(set)));
  const l3 = third.lifts.find((l) => l.id === lift.id)!;
  say(third.rules.quiet === 'set' && l3.paceNow === 'full', 'and loaded: as set, the lift at full');
  // an older save: no rule, no pace of the moment for a lift with a pace of its own
  const old = JSON.parse(JSON.stringify(usual));
  delete old.rules;
  for (const l of old.lifts) delete l.paceNow;
  const fourth = bare();
  fourth.restore(old);
  const l4 = fourth.lifts.find((l) => l.id === lift.id)!;
  say(fourth.rules.quiet === 'queue' && l4.paceNow === 'full', 'an older save loads with the usual rule and each lift at the pace on its card');
}

console.log(failed ? `${failed} FAILED` : 'all held');
process.exit(failed ? 1 : 0);
