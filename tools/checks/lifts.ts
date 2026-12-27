import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { LIFT_ORDER, LIFT_TYPES, PACES, PACE_ORDER, liftCapacity } from '../../src/sim/liftTypes';

// More that a lift can do: riding down on chairs, a mid-station on a standing lift,
// a lift run at half or a third, and the kinds of lift on offer.
const seed = Number(process.argv[2] ?? 7);
const k = (v: number) => `${Math.round(v / 1000)}k`;
const make = () => {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  return { resort, s };
};
/** Run to closing time of the day `days` on from today (0: today). */
const day = (s: Session, days = 0) => {
  s.clock.speed = 1;
  const on = s.clock.day + days;
  for (let t = 0; (s.clock.day < on || s.clock.hour < 16.6) && t < 3_000_000; t++) s.step(2);
};

console.log('— the kinds —');
for (const id of LIFT_ORDER) {
  const t = LIFT_TYPES[id];
  console.log(`${t.short.padEnd(11)} ${String(t.seats).padStart(2)} seats  ${t.speed} m/s  ${String(liftCapacity(t)).padStart(5)}/h  down ${t.down}  mid-stations ${t.maxBends}  wind ${t.windLimit}  station ${k(t.costStation)}  €${t.costPerMetre}/m  run €${t.runningPerHour}/h  staff €${t.staffPerDay}`);
}

console.log('— a day as built —');
{
  const { resort, s } = make();
  day(s);
  const p = s.people;
  for (const l of resort.lifts) {
    const lr = p.lifts.get(l.id)!;
    console.log(`${l.name} (${l.type}): rides ${lr.ridesToday}, down ${lr.downToday}`);
  }
  console.log(`on the mountain ${p.guests.length}`);
}

console.log('— a mid-station on the standing lift —');
{
  const { resort, s } = make();
  const l = resort.lifts[0];
  const mid = { x: (l.base.x + l.top.x) / 2, z: (l.base.z + l.top.z) / 2 };
  const nx = -(l.top.z - l.base.z) / l.length;
  const nz = (l.top.x - l.base.x) / l.length;
  for (const off of [0, 12, 40, 90, 200]) {
    const sp = resort.planStation(l, mid.x + nx * off, mid.z + nz * off);
    console.log(`  ${off} m beside the line: ${sp.straight ? 'straight' : 'bends'}, at ${sp.at}, cost ${k(sp.cost)}, length ${Math.round(sp.plan.length)} (was ${Math.round(l.length)}), towers ${sp.plan.towers.length} (was ${l.towers.length}) ${sp.plan.issues.join('; ')}`);
  }
  const before = { id: l.id, name: l.name, addons: l.addons.join('+'), mode: l.mode, n: l.stations.length, hist: resort.history.length };
  resort.setLiftPace(l.id, 'half');
  const built = resort.addStation(l.id, mid.x, mid.z)!;
  console.log('  built', { id: built.id, name: built.name, stations: built.stations.length, pace: built.pace, at: resort.lifts.indexOf(built) }, 'was', before, 'steps added', resort.history.length - before.hist);
  s.people.rebuild();
  day(s);
  const lr = s.people.lifts.get(built.id)!;
  console.log(`  a day with it: rides ${lr.ridesToday}, down ${lr.downToday}, queues per station up ${lr.qUp.map((q) => q.length)} down ${lr.qDown.map((q) => q.length)}`);
  const saved = JSON.parse(JSON.stringify(resort.serialize()));
  console.log('  saved', JSON.stringify(saved.lifts[0]).slice(0, 200));
  const np = resort.planNoStation(built, 1);
  console.log(`  taking it out: cost ${k(np.cost)} ${np.plan.issues.join('; ')}`);
  const gone = resort.removeStation(built.id, 1);
  console.log('  taken out:', gone ? { stations: gone.stations.length, id: gone.id, pace: gone.pace } : null);
  console.log('  undo:', resort.undo(), '->', resort.lifts[0].stations.length, 'stations; undo:', resort.undo(), '->', resort.lifts[0].stations.length);
}

console.log('— at full, half and a third —');
for (const share of PACE_ORDER) {
  const { resort, s } = make();
  for (const l of resort.lifts) resort.setLiftPace(l.id, share);
  s.people.rebuild();
  day(s, 2);
  const l = resort.lifts[0];
  const lr = s.people.lifts.get(l.id)!;
  const days = s.economy.days.slice(-2) as any[];
  const h = s.people.history.slice(-2);
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  console.log(`  ${share}: ${lr.n} carriers, ${l.capacity}/h, running at ${Math.round(PACES[share].cost * 100)}%; two days before today: visitors ${h.map((x) => x.visitors).join(',')} mood ${h.map((x) => Math.round(x.mood)).join(',')}; today mean wait ${Math.round(lr.waitN ? lr.waitSum / lr.waitN : 0)} s; lifts cost ${days.map((d) => Math.round(d.cost.lifts ?? 0)).join(',')}; result ${days.map((d) => Math.round(sum(d.inc) - sum(d.cost))).join(',')}`);
}
