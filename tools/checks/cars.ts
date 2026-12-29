import { LOT_SLOTS, lotEntry } from '../../src/gen/carPark';
import { ROAD_HALF, roadwayOf } from '../../src/gen/roadway';
import { generateWorld } from '../../src/gen/terrain';
import { BUS_KIND, CAR_KINDS, Lot, Pose, createDriving } from '../../src/render/driving';
import { SECONDS_PER_HOUR } from '../../src/sim/clock';

// Cars on the valley road.
// 1. They fill the places by the village and in the car parks as visitors come, and empty them.
// 2. No car goes through another, or through a bus.
// 3. Somebody crossing the road is not driven into.
// 4. Nobody stands on the road for good.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const world = generateWorld(seed);
const road = roadwayOf(world);
if (!road) {
  console.log('This mountain has no valley road.');
  process.exit(0);
}
const rnd = (() => {
  let a = seed * 7919 + 1;
  return () => ((a = (a * 48271) % 2147483647) / 2147483647);
})();
console.log(`road ${Math.round(road.total)} m, ${road.slots.length} places at the roadside`);

// a car park a hundred metres off the road, at a place well along it
const P = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
road.point(road.stop > road.total / 2 ? road.stop - 420 : road.stop + 420, 0, P);
const join = { ...P };
const line: number[] = [];
for (let d = 0; d <= 120; d += 6) line.push(join.x - join.tz * d, join.z + join.tx * d);
const lx = join.x - join.tz * 128;
const lz = join.z + join.tx * 128;
// (turned by the mountain's number, so that its road comes in from every side)
const lot: Lot = { x: lx, y: world.heightAt(lx, lz), z: lz, rot: Math.atan2(join.x - lx, join.z - lz) + (seed % 4) * (Math.PI / 2) + 0.2, line, full: 0 };
const shut = lotEntry(lot, line).shut.size;

const drivers = createDriving(world, road);
const corners = (p: Pose, k: { long: number; half: number }): [number, number][] =>
  ([[-1, -1], [-1, 1], [1, 1], [1, -1]] as const).map(([a, b]) => [p.x + Math.sin(p.yaw) * k.long * a + Math.cos(p.yaw) * k.half * b, p.z + Math.cos(p.yaw) * k.long * a - Math.sin(p.yaw) * k.half * b]);
/** how deep two boxes are in one another, m (below nought: apart) */
const depth = (a: [number, number][], b: [number, number][]): number => {
  let least = Infinity;
  for (const q of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const nx = q[i + 1][1] - q[i][1];
      const nz = q[i][0] - q[i + 1][0];
      const l = Math.hypot(nx, nz);
      const on = (r: [number, number][]) => r.map((c) => (c[0] * nx + c[1] * nz) / l);
      const [u, v] = [on(a), on(b)];
      least = Math.min(least, Math.min(Math.max(...u), Math.max(...v)) - Math.max(Math.min(...u), Math.min(...v)));
    }
  }
  return least;
};

interface Walker { s: number; o: number; dir: number; pace: number }
let walkers: Walker[] = [];
let clash = 0;
let deepest = 0;
let hurt = 0;
let crossed = 0;
let stoodFor = 0;
let longest = 0;
let most = 0;
let came = 0;
let where = '';
const step = 0.4;
const ends = [Math.max(60, road.stop - 700), road.stop, Math.min(road.total - 60, road.stop + 700)];
drivers.setStops(ends);
const open = road.slots.filter((b) => ends.every((e) => Math.abs(e - b.s) >= 20)).length;
let bus = { s: road.stop - 300, dir: 1, dwell: 0 };
const share = (h: number): number => Math.max(0, Math.min(1, h < 12 ? (h - 7.5) / 3 : (18.2 - h) / 3));
const seen = new Set<object>();
const checks: string[] = [];
let wrong = 0;
for (let t = 0; t < 14 * SECONDS_PER_HOUR; t += step) {
  const hour = 6 + t / SECONDS_PER_HOUR;
  lot.full = share(hour) * 0.9;
  drivers.setLots([lot]);
  // the bus as the simulation has it: at its speed whatever is in the way, with calls
  if (bus.dwell > 0) bus.dwell -= step;
  else {
    bus.s += bus.dir * 12 * step;
    for (const e of ends) if (Math.abs(bus.s - e) < 2.5 && rnd() < 0.999) {
      bus = { s: e + bus.dir * 2.6, dir: e === ends[0] ? 1 : e === ends[2] ? -1 : bus.dir, dwell: 24 };
      if (bus.dir > 0 && e === ends[0]) bus.s = e + 2.6;
      if (bus.dir < 0 && e === ends[2]) bus.s = e - 2.6;
      break;
    }
  }
  if (rnd() < step / 25) walkers.push({ s: road.stop + (rnd() - 0.5) * 700, o: -11, dir: 1, pace: 0.9 + rnd() * 2 });
  const list: number[] = [];
  for (const w of walkers) {
    w.o += w.pace * step;
    road.point(w.s, w.o, P);
    const x = P.x;
    const z = P.z;
    road.point(w.s, w.o + w.pace * 1.6, P);
    list.push(x, z, P.x, P.z);
  }
  crossed += walkers.filter((w) => w.o > 11).length;
  walkers = walkers.filter((w) => w.o <= 11);
  drivers.step(step, hour, share(hour), list, [bus], { x: world.village.x, z: world.village.z });
  const on = drivers.cars.filter((c) => !c.hidden);
  most = Math.max(most, on.length);
  for (const c of drivers.cars) {
    if (!seen.has(c)) {
      seen.add(c);
      came++;
    }
    if (!c.ready) longest = Math.max(longest, c.stood);
    if (c.stood > 0.5 && !c.ready) stoodFor += step;
  }
  const boxes = [...on.map((c) => ({ p: c as Pose, k: CAR_KINDS[c.kind], v: c.v, n: `car ${c.lot < 0 ? 'road' : 'lot'} ${c.coming ? 'in' : 'out'} leg ${c.leg} at ${c.s.toFixed(0)}/${c.way[c.leg].long.toFixed(0)} v ${c.v.toFixed(1)}` })), ...drivers.buses.map((b) => ({ p: b as Pose, k: BUS_KIND, v: b.v, n: `bus v ${b.v.toFixed(1)}` })), ...drivers.parked().map((p) => ({ p: p as Pose, k: CAR_KINDS[p.kind], v: 0, n: 'parked' }))];
  const moving = on.length + drivers.buses.length;
  for (let i = 0; i < moving; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (Math.hypot(boxes[i].p.x - boxes[j].p.x, boxes[i].p.z - boxes[j].p.z) > 14) continue;
      const d = depth(corners(boxes[i].p, boxes[i].k), corners(boxes[j].p, boxes[j].k));
      // (in the tightest bends the tail of a bus and the nose of a car come this near on paper)
      if (d > 0.3) {
        clash++;
        if (d > deepest) {
          deepest = d;
          where = `${boxes[i].n} / ${boxes[j].n} at ${hour.toFixed(2)}`;
        }
        if (checks.length < 6 && !checks.some((q) => q.slice(0, 22) === `${boxes[i].n}/${boxes[j].n}`.slice(0, 22))) checks.push(`${boxes[i].n}/${boxes[j].n} ${d.toFixed(2)} m`);
      }
    }
    if (boxes[i].v < 1) continue;
    const b = boxes[i];
    for (let q = 0; q < list.length; q += 4) {
      const dx = list[q] - b.p.x;
      const dz = list[q + 1] - b.p.z;
      const f = dx * Math.sin(b.p.yaw) + dz * Math.cos(b.p.yaw);
      const s = dx * Math.cos(b.p.yaw) - dz * Math.sin(b.p.yaw);
      // (in front of it or under it: someone who walks into the side of a car is not run over)
      if (Math.abs(s) < b.k.half && f > b.k.long * 0.5 && f < b.k.long + 0.1) hurt++;
    }
  }
  const h = Math.floor(hour * 2) / 2;
  if (Math.abs(hour - h) < step / SECONDS_PER_HOUR && h >= 9 && h <= 18.5) {
    const want = Math.round(open * share(hour)) + Math.round((LOT_SLOTS.length - shut) * lot.full);
    const have = drivers.parked().length + drivers.cars.filter((c) => c.coming || c.ready).length;
    wrong = Math.max(wrong, Math.abs(want - have));
  }
}
say(came > 60, `${came} cars drove, ${most} at once at most`);
say(wrong <= 22, `parked follows the visitors: never more than ${wrong} cars out of ${road.slots.length + LOT_SLOTS.length} behind`);
say(clash === 0, `no car goes through another: ${clash} moments${clash ? `, ${deepest.toFixed(2)} m deep, ${where}; ${checks.join(' | ')}` : ''}`);
say(hurt === 0, `${crossed} people crossed the road, ${hurt} moments in front of a moving bumper; drivers waited ${Math.round(stoodFor)} s in all`);
say(longest < 40, `nobody stands on the road for good: ${longest.toFixed(0)} s at the longest`);
say(drivers.parked().length <= 2, `at eight in the evening ${drivers.parked().length} cars are left`);
say(road.slots.every((b) => Math.abs(b.s - road.stop) < 240) && ROAD_HALF > 4, 'the places are on the stretch below the village');
process.exit(failed ? 1 : 0);
