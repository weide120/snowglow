import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, PARKING_FEES, PARKING_MAIN, PARKING_MORE, Resort, TRANSPORT } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { GuestState } from '../../src/sim/people';
import { parkingPlaces, villageLinks } from '../../src/sim/village';
import { sumOf } from '../../src/sim/economy';

// More than one way in, and getting people here:
// 1. A car park away from the village, with a lift and a run of its own, is a way in: people
//    arrive there, ski there and go home from there; the lift and the run count as reachable.
// 2. With no ski bus the two ends of the resort are two resorts; with one, people cross over and
//    are back at their own car by the evening.
// 3. A car park that leads nowhere holds no places.
// 4. A parking fee earns and keeps a few away; the valley bus, the train and the coaches bring
//    people who need no place; the buses cost what they say.
// 5. People who arrive by a way in that is joined to the village count toward the villagers' trade.
// 6. All of it survives a save.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
if (world.arrival !== 'village' || world.road.length < 80) {
  console.log(`seed ${seed}: no valley village with a road here; nothing to check`);
  process.exit(0);
}

/** A car park by the road at least `far` m from the village, with a slope beside it that takes a lift and a run. */
function secondBase(far: number): { park: ReturnType<Resort['planBuilding']>; lift: ReturnType<Resort['planLift']>; run: ReturnType<Resort['planRun']> } | null {
  const r = world.road;
  for (let q = 0; q < r.length - 4; q += 6) {
    const rx = r[q];
    const rz = r[q + 1];
    if (Math.hypot(rx - world.village.x, rz - world.village.z) < far) continue;
    const nx = r[q + 2] - rx;
    const nz = r[q + 3] - rz;
    const l = Math.hypot(nx, nz) || 1;
    for (const off of [55, -55, 75, -75]) {
      const px = rx - (nz / l) * off;
      const pz = rz + (nx / l) * off;
      const park = resort.planBuilding('parking', px, pz);
      // (on easy ground beside the road, as a car park had to be when this was written: one terraced into the bank, or
      // up a road of its own, is another case, and `carpark.ts` looks at those)
      if (park.issues.length || park.cost > BUILDING_TYPES.parking.cost) continue;
      // up the hill from the car park: the way the ground rises
      const gx = world.heightAt(px + 40, pz) - world.heightAt(px - 40, pz);
      const gz = world.heightAt(px, pz + 40) - world.heightAt(px, pz - 40);
      const gl = Math.hypot(gx, gz);
      if (gl < 2) continue;
      for (const turn of [0, 0.35, -0.35, 0.7, -0.7]) {
        const ux = (gx / gl) * Math.cos(turn) - (gz / gl) * Math.sin(turn);
        const uz = (gx / gl) * Math.sin(turn) + (gz / gl) * Math.cos(turn);
        for (const len of [520, 640, 760, 420]) {
          const base = { x: px + ux * 95 - uz * 45, z: pz + uz * 95 + ux * 45 };
          const top = { x: base.x + ux * len, z: base.z + uz * len };
          if (world.heightAt(top.x, top.z) - world.heightAt(base.x, base.z) < 60) continue;
          for (const type of ['chair4', 'drag'] as const) {
            const lift = resort.planLift(type, [base, top]);
            if (lift.issues.length) continue;
            // the run comes down beside the line and ends by the valley station
            const sx = -uz * 46;
            const sz = ux * 46;
            const run = resort.planRun([top.x + sx - ux * 10, top.z + sz - uz * 10, (top.x + base.x) / 2 + sx * 1.3, (top.z + base.z) / 2 + sz * 1.3, base.x + sx, base.z + sz], 36);
            if (run.issues.length) continue;
            return { park, lift, run };
          }
        }
      }
    }
  }
  return null;
}

const plan = secondBase(1100) ?? secondBase(800);
if (!plan) {
  console.log(`seed ${seed}: found no second base by the road; nothing to check`);
  process.exit(0);
}
const s = new Session(resort, seed);
const p = s.people;
const eco = s.economy;
const news: string[] = [];
s.news = ((text: string) => news.push(text)) as typeof s.news;
resort.setTransport({ buses: 0 });
const lift = resort.addLift(plan.lift, { name: 'Zweitbahn' });
const run = resort.addRun(plan.run, { name: 'Zweithang' });
const day = (): void => {
  const d = s.clock.day;
  while (s.clock.day === d) s.step(2);
};
const until = (hour: number): void => {
  while (s.clock.hour < hour || s.clock.hour > hour + 0.5) s.step(2);
};

console.log('— a lift and a run away from the village, no car park yet —');
s.step(0.01);
{
  const net = p.net;
  say(net.gates.length === 1, 'one way in: the village');
  say(net.entry[net.stationNode(lift, 0)] > 3, 'nobody can get to the far lift');
}

console.log('— a car park beside them —');
const park = resort.addBuilding(plan.park, { name: 'Parkplatz Au' });
s.step(0.01);
{
  const net = p.net;
  const far = Math.round(Math.hypot(park.x - world.village.x, park.z - world.village.z));
  say(net.gates.length === 2 && net.gates[1].id === park.id, `two ways in: the village and ${park.name}, ${far} m apart`);
  say(net.entry[net.stationNode(lift, 0)] <= 3 && net.ease[net.stationNode(lift, lift.stations.length - 1)] <= 3, `the far lift can be reached and left (hardest grade to it ${net.entry[net.stationNode(lift, 0)]}, away from its top ${net.ease[net.stationNode(lift, lift.stations.length - 1)]})`);
  say(net.entry[net.runNode(run, false)] <= 3, 'so can the top of the far run');
  say(!net.edges.some((e) => e.kind === 'bus'), 'no ski bus: nothing joins the two ways in');
  say(p.gatePull[1].some((v) => v > 0), `people would park at ${park.name}: pull by ability ${p.gatePull[1].map((v) => v.toFixed(2)).join(' ')} (the village ${p.gatePull[0].map((v) => v.toFixed(2)).join(' ')})`);
  say(p.parkingPlaces() === PARKING_MAIN + PARKING_MORE && parkingPlaces(resort) === PARKING_MAIN + PARKING_MORE, `parking for ${p.parkingPlaces()}`);
}

// a day without a bus: two resorts side by side
let crossed = 0;
let farRides = 0;
let wrongEnd = 0;
{
  day();
  until(11.5);
  const net = p.net;
  const homeNode = net.gates[1].node;
  const mine = p.guests.filter((g) => g.gate === 1);
  // nobody from the far car park is on the village's side, and the other way round
  const farNodes = new Set<number>();
  for (const n of net.nodes) if (isFinite(net.homes[1][3][n.id])) farNodes.add(n.id);
  for (const g of p.guests) {
    const there = farNodes.has(g.node);
    if ((g.gate === 1) !== there && g.state !== GuestState.Gone) crossed++;
  }
  say(mine.length > 10, `at half past eleven ${mine.length} of ${p.guests.length} on the mountain came by ${park.name} (${p.gateCars[1]} parked there, ${p.gateCars[0]} in the village)`);
  say(crossed === 0, `${crossed} of them on the wrong side of a resort that nothing joins`);
  const before = p.today.rescued;
  // to the end of the day: everyone leaves from where they came
  const left: number[] = [0, 0];
  const keep = p.onLeave;
  const hurt = new Set<number>();
  const keepHurt = p.onHurt;
  p.onHurt = (g, ...rest) => {
    hurt.add(g.id);
    keepHurt?.(g, ...rest);
  };
  p.onLeave = (g) => {
    keep?.(g);
    const gate = net.gates[g.gate];
    const nd = net.nodes[g.node];
    // (someone hurt is carried off from where they fell)
    const off = g.gate === 1 ? nd && Math.hypot(g.x - park.x, g.z - park.z) > 140 : Math.hypot(g.x - world.village.x, g.z - world.village.z) > world.village.r + 500;
    if (off && !hurt.has(g.id)) {
      wrongEnd++;
      console.log(`     way in ${g.gate}, left from ${Math.round(g.x)},${Math.round(g.z)} at ${s.clock.hour.toFixed(2)}: ${Math.round(Math.hypot(g.x - park.x, g.z - park.z))} m from the car park, ${Math.round(Math.hypot(g.x - world.village.x, g.z - world.village.z))} m from the village; mood ${Math.round(g.mood)}, "${g.thought}"`);
    }
    left[g.gate]++;
    void gate;
    void homeNode;
  };
  farRides = p.lifts.get(lift.id)?.ridesToday ?? 0;
  until(18.5);
  farRides = Math.max(farRides, p.lifts.get(lift.id)?.ridesToday ?? 0);
  p.onLeave = keep;
  p.onHurt = keepHurt;
  say(left[1] > 10 && wrongEnd === 0, `${left[1]} went home from ${park.name} and ${left[0]} from the village; ${wrongEnd} left from the wrong place`);
  say(farRides > 50, `${lift.name} gave ${farRides} rides`);
  say(p.today.rescued === before, `${p.today.rescued - before} had to be fetched`);
}

console.log('— a ski bus —');
{
  day();
  resort.setTransport({ buses: 1 });
  s.step(0.01);
  const net = p.net;
  const line = p.busLine;
  const bus = net.edges.filter((e) => e.kind === 'bus');
  say(!!line && bus.length === 2, line ? `one bus on a line of ${Math.round(line.length)} m: there and back in ${Math.round(line.round / 60)} min of skiing time, a wait of ${Math.round(line.wait)} s on average; the ride with the walk to the stop counts ${Math.round(bus[0]?.time ?? 0)} s` : 'NO LINE');
  const links = villageLinks(net);
  say(links[0] === 1 && links[1] > 0.3 && links[1] < 1, `the way from ${park.name} to the village counts ${links[1].toFixed(2)} of a visitor for the villagers`);
  // a day when the far lift stands still and three times the usual crowd calls: the village fills, the rest
  // leave the car at the far car park and come over by bus
  resort.setLiftMode(lift.id, 'closed');
  const keepExpected = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(p), 'expected')!;
  Object.defineProperty(p, 'expected', { get: () => keepExpected.get!.call(p) * 3.2, configurable: true });
  let most = 0;
  let aboardMax = 0;
  let seenMoving = false;
  const s0 = p.buses[0]?.s ?? 0;
  const d = s.clock.day;
  let over = 0;
  let farAtVillage = 0;
  while (s.clock.day === d) {
    s.step(2);
    let riding = 0;
    for (const g of p.guests) if (g.state === GuestState.Bus) riding++;
    most = Math.max(most, riding);
    for (const b of p.buses) {
      aboardMax = Math.max(aboardMax, b.aboard.length);
      if (b.aboard.length > TRANSPORT.bus.seats) over++;
      if (Math.abs(b.s - s0) > 50) seenMoving = true;
    }
    // (the village is jammed that day, a quarter of an hour at its lifts: those who come over look at the queue, ski
    // what can be had without it and go back, so they are counted at their most through the morning, not at noon)
    if (s.clock.hour > 9.5 && s.clock.hour < 13) farAtVillage = Math.max(farAtVillage, p.guests.filter((g) => g.gate === 1 && !g.goingHome && g.state !== GuestState.Bus && Math.hypot(g.x - park.x, g.z - park.z) > 600).length);
  }
  delete (p as unknown as Record<string, unknown>).expected;
  resort.setLiftMode(lift.id, 'auto');
  const yesterday = p.history[p.history.length - 1];
  say(seenMoving, 'the bus drove its line');
  say(p.gateCarsYesterday[1] > 30 && p.busRidesYesterday > 30, `${p.gateCarsYesterday[0]} parked in the village, ${p.gateCarsYesterday[1]} at ${park.name} with its lift shut: the bus gave ${p.busRidesYesterday} rides; at most ${most} waiting or riding at once, ${aboardMax} aboard`);
  say(farAtVillage > 10, `through the morning as many as ${farAtVillage} of those who parked at ${park.name} were on the village's side at once`);
  const waits = p.history.length ? news.filter((t) => /bus/i.test(t)).length : 0;
  void waits;
  say(over === 0, `never more aboard than its ${TRANSPORT.bus.seats} seats`);
  say(yesterday.rescued === 0, `${yesterday.rescued} fetched by the patrol that day`);
  const book = eco.days[eco.days.length - 1];
  say(Math.abs((book.cost.transport ?? 0) - TRANSPORT.bus.perDay) < 0.5, `the bus cost € ${Math.round(book.cost.transport ?? 0)} that day`);
  // nobody is left at a stop or on the bus overnight
  const stuck = p.guests.filter((g) => g.state === GuestState.Bus).length;
  say(stuck === 0, `${stuck} still at a stop after the day`);
  // three buses: a shorter wait
  resort.setTransport({ buses: 3 });
  s.step(0.01);
  say(!!p.busLine && p.buses.length === 3 && p.busLine.wait < (line?.wait ?? 0) / 2.5, `three buses: a wait of ${Math.round(p.busLine?.wait ?? 0)} s`);
  // more than three can be put on the line: eight, and no more than twelve however many are asked for
  resort.setTransport({ buses: 8 });
  s.step(0.01);
  const eight = p.busLine?.wait ?? 0;
  const eightOut = p.buses.length;
  resort.setTransport({ buses: 40 });
  s.step(0.01);
  say(eightOut === 8 && eight < (line?.wait ?? 0) / 7 && p.buses.length === 12 && resort.transport.buses === 12, `eight buses: a wait of ${Math.round(eight)} s; asked for forty, ${p.buses.length} run`);
  resort.setTransport({ buses: 1 });
}

console.log('— a car park that leads nowhere —');
{
  // another lot by the road, away from every lift
  let lone: ReturnType<Resort['planBuilding']> | null = null;
  const r = world.road;
  for (let q = 0; q < r.length - 4 && !lone; q += 6) {
    const rx = r[q];
    const rz = r[q + 1];
    if (Math.hypot(rx - world.village.x, rz - world.village.z) < 900 || Math.hypot(rx - park.x, rz - park.z) < 700) continue;
    if (resort.lifts.some((l) => l.stations.some((st) => Math.hypot(st.x - rx, st.z - rz) < 480))) continue;
    const nx = r[q + 2] - rx;
    const nz = r[q + 3] - rz;
    const l = Math.hypot(nx, nz) || 1;
    for (const off of [55, -55]) {
      const pl = resort.planBuilding('parking', rx - (nz / l) * off, rz + (nx / l) * off);
      if (!pl.issues.length) {
        lone = pl;
        break;
      }
    }
  }
  if (!lone) console.log('     (no room for a third car park on this road)');
  else {
    resort.setTransport({ buses: 0 });
    const b = resort.addBuilding(lone, { name: 'Parkplatz Wiesen' });
    s.step(0.01);
    say(p.net.gates.length === 3 && p.gatePull[2].every((v) => v === 0), 'no lift near it and no bus: nobody would park there');
    say(p.parkingPlaces() === PARKING_MAIN + PARKING_MORE, `its places do not count: parking for ${p.parkingPlaces()} (on paper ${parkingPlaces(resort)})`);
    resort.setTransport({ buses: 1 });
    s.step(0.01);
    say(p.gatePull[2].some((v) => v > 0) && p.parkingPlaces() === PARKING_MAIN + 2 * PARKING_MORE, `with the ski bus it is a car park like the others: parking for ${p.parkingPlaces()}`);
    resort.removeBuilding(b.id);
    s.step(0.01);
    say(p.net.gates.length === 2, 'removed again: two ways in');
  }
}

console.log('— a fee for parking, and people who come without a car —');
{
  day();
  const plain = p.history[p.history.length - 1];
  const plainBook = eco.days[eco.days.length - 1];
  resort.setTransport({ fee: 2 });
  day();
  const paid = p.history[p.history.length - 1];
  const paidBook = eco.days[eco.days.length - 1];
  const fee = PARKING_FEES[2];
  const got = paidBook.inc.parking ?? 0;
  say(got > 0 && Math.abs(got - ((paid.cars ?? 0) * fee) / 2.4) < got * 0.12, `€ ${fee} a car: € ${Math.round(got)} from the cars of ${Math.round(paid.cars ?? 0)} people`);
  say(Math.abs(p.carPull - (1 - 0.012 * fee)) < 1e-6, `and about ${Math.round((1 - p.carPull) * 100)} in a hundred of those who would have driven up stay away`);
  say((plainBook.inc.parking ?? 0) === 0, `nothing on the day before, when parking was free (${Math.round(plain.cars ?? 0)} came by car)`);
  resort.setTransport({ fee: 0, valleyBus: true, rail: true });
  const by: Record<string, number> = {};
  const count = p.onArrive;
  p.onArrive = (g) => {
    count?.(g);
    by[g.came] = (by[g.came] ?? 0) + 1;
  };
  day();
  p.onArrive = count;
  const bussed = p.history[p.history.length - 1];
  const busBook = eco.days[eco.days.length - 1];
  say((by.bus ?? 0) > 10 && (by.bus ?? 0) <= TRANSPORT.valleyBus.brings + 2 && (by.rail ?? 0) > 10 && (by.rail ?? 0) <= TRANSPORT.rail.brings + 2, `the valley bus and the train ticket: of ${bussed.visitors} visitors ${by.bus ?? 0} came by bus and ${by.rail ?? 0} by train; ${by.car ?? 0} by car, ${by.bed ?? 0} from a bed here`);
  say(Math.abs((bussed.cars ?? 0) - (by.car ?? 0)) < 3, `only those who drove took a parking place: ${Math.round(bussed.cars ?? 0)}`);
  say(Math.abs((busBook.cost.transport ?? 0) - TRANSPORT.bus.perDay - TRANSPORT.valleyBus.perDay) < 0.5, `buses cost € ${Math.round(busBook.cost.transport ?? 0)} that day`);
  resort.setTransport({ valleyBus: false, rail: false, coaches: true });
  // coach parties: at the weekend only, and all at once at nine
  let weekend = 0;
  let weekday = 0;
  let offHours = 0;
  const keep = p.onArrive;
  p.onArrive = (g) => {
    keep?.(g);
    if (g.came !== 'coach') return;
    if (((s.clock.day - 1) % 7) >= 5) weekend++;
    else weekday++;
    if (s.clock.hour < 8.6 || s.clock.hour > 9.5) offHours++;
  };
  for (let q = 0; q < 7 && s.clock.winter; q++) day();
  p.onArrive = keep;
  say(weekend > 40 && weekday === 0 && offHours === 0, `coach parties: ${weekend} people over the weekend, ${weekday} on weekdays, ${offHours} at any time but nine`);
  resort.setTransport({ coaches: false });
  void sumOf;
}

console.log('— saved and loaded —');
{
  resort.setTransport({ buses: 2, fee: 1, fullFree: true, valleyBus: true });
  const data = JSON.parse(JSON.stringify({ ...resort.serialize(), game: s.serialize() }));
  const w2 = generateWorld(seed);
  const r2 = new Resort(w2, scatterWorld(w2).forestDensity);
  r2.restore(data);
  const s2 = new Session(r2, seed);
  s2.restore(data.game);
  s2.step(0.01);
  const t = r2.transport;
  say(t.buses === 2 && t.fee === 1 && t.fullFree && t.valleyBus && !t.rail, `the arrangements: ${JSON.stringify(t)}`);
  say(s2.people.net.gates.length === 2 && s2.people.buses.length === 2, `two ways in and two buses on the line`);
  // a save from before any of this: one bus, no fee
  delete data.transport;
  const w3 = generateWorld(seed);
  const r3 = new Resort(w3, scatterWorld(w3).forestDensity);
  r3.restore(data);
  say(r3.transport.buses === 1 && r3.transport.fee === 0, 'an older save loads with one ski bus and free parking');
}

console.log(failed ? `${failed} FAILED` : 'all held');
process.exit(failed ? 1 : 0);
