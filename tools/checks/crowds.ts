import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// People steer away from crowds where there is another way:
// 1. Two lifts side by side from the same base: the queues stay close to each other, and nobody
//    stands a quarter of an hour at one while the other has room.
// 2. Two places to eat a short walk apart, one of them small: the small one fills, the people who
//    find it full go on to the other, and few of them complain.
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
const first = resort.lifts[0];

// a second lift of the same kind beside the first, base and top within a short walk of its stations
let twin = null;
for (let off = 26; off <= 60 && !twin; off += 6) {
  for (const sg of [1, -1]) {
    const dx = first.top.x - first.base.x;
    const dz = first.top.z - first.base.z;
    const l = Math.hypot(dx, dz);
    const nx = (-dz / l) * off * sg;
    const nz = (dx / l) * off * sg;
    const plan = resort.planLift(first.type, [{ x: first.base.x + nx, z: first.base.z + nz }, { x: first.top.x + nx, z: first.top.z + nz }]);
    if (!plan.issues.length) {
      twin = resort.addLift(plan);
      break;
    }
  }
}
say(!!twin, twin ? `${twin.name}, the same kind of lift, stands beside ${first.name}` : 'no room for a second lift beside the first');

// two places to eat by the top of the first lift: a kiosk and a restaurant
const near = (kind: Parameters<Resort['planBuilding']>[0], cx: number, cz: number, from: number, to: number) => {
  for (let ring = from; ring <= to; ring += 10) {
    for (let a = 0; a < 6.28; a += 0.3) {
      const plan = resort.planBuilding(kind, cx + Math.cos(a) * ring, cz + Math.sin(a) * ring);
      if (!plan.issues.length) return resort.addBuilding(plan);
    }
  }
  return null;
};
const small = near('kiosk', first.top.x, first.top.z, 30, 110);
const big = small ? near('restaurant', small.x, small.z, 40, 160) : null;
say(!!small && !!big, small && big ? `${small.name} (${BUILDING_TYPES.kiosk.places} places) and ${big.name} (${BUILDING_TYPES.restaurant.places} places) stand ${Math.round(Math.hypot(small.x - big.x, small.z - big.z))} m apart at the top` : 'no room for the two places to eat');

const s = new Session(resort, seed);
s.fitFleet();
const p = s.people;
s.clock.speed = 1;

let worstA = 0;
let worstB = 0;
let gapSum = 0;
let gapN = 0;
let lopsided = 0;
let smallFull = 0;
let bothFull = 0;
let samples = 0;
const fullSaid = () => p.topThoughts(40).filter((t) => t.code === 'full' || (t.code === 'hungry' && t.subject === 'full')).reduce((n, t) => n + t.count, 0);
for (let day = 2; day <= 4; day++) {
  while (!(s.clock.day === day && s.clock.hour >= 16.5)) {
    s.step(2);
    if (s.clock.day !== day || s.clock.hour < 9.5) continue;
    if (Math.round(s.clock.time) % 60 > 1) continue;
    samples++;
    const a = p.lifts.get(first.id);
    const b = twin ? p.lifts.get(twin.id) : null;
    if (a && b) {
      const wa = a.waitFor(0, false);
      const wb = b.waitFor(0, false);
      worstA = Math.max(worstA, wa);
      worstB = Math.max(worstB, wb);
      if (Math.max(wa, wb) > 120) {
        gapSum += Math.abs(wa - wb);
        gapN++;
        // one stands long while the other is nearly free
        if (Math.max(wa, wb) > 480 && Math.min(wa, wb) < 120) lopsided++;
      }
    }
    if (small && (p.eating.get(small.id) ?? 0) >= BUILDING_TYPES.kiosk.places) {
      smallFull++;
      // (full as someone setting out for it reckons: the tables taken and those spoken for by people on their way there)
      if (big && (p.eating.get(big.id) ?? 0) + ((p as unknown as { bound: Map<number, number> }).bound.get(big.id) ?? 0) >= BUILDING_TYPES.restaurant.places * 0.97) bothFull++;
    }
  }
  const went = small ? (p.wentOn.get(small.id) ?? 0) : 0;
  const sold = (id: number) => s.economy.sales.get(id)?.n ?? 0;
  console.log(`     day ${day}: ${s.people.today.visitors} visitors; longest wait ${Math.round(worstA)} s at ${first.name} (${p.lifts.get(first.id)?.ridesToday} rides), ${Math.round(worstB)} s at ${twin?.name} (${twin ? p.lifts.get(twin.id)?.ridesToday : 0} rides); ${small?.name} served ${small ? sold(small.id) : 0}, ${big?.name} ${big ? sold(big.id) : 0}; ${went} found the small one full and went on; "full" said ${fullSaid()} times`);
  if (day === 4) {
    say(gapN === 0 || gapSum / gapN < 240, `while either queue is over two minutes the two differ by ${gapN ? Math.round(gapSum / gapN) : 0} s on average (${gapN} minutes looked at)`);
    say(lopsided === 0, `${lopsided} minutes in which one lift had over eight minutes of queue and the other under two`);
    if (small && big) {
      say(smallFull === 0 || went > 0 || sold(big.id) > sold(small.id), `the small place was full in ${smallFull} of ${samples} minutes looked at; today ${went} went on from it and the big one served ${sold(big.id)}`);
      // (with both places full at once there is nowhere to go on to, and saying so is fair)
      say(fullSaid() <= Math.max(6, s.people.today.visitors * 0.03) || bothFull > 0, `"full" was said ${fullSaid()} times among ${s.people.today.visitors} visitors; both places were full at once in ${bothFull} of the minutes looked at`);
    }
  }
}
say(p.today.rescued === 0, `${p.today.rescued} fetched by the patrol on the last day`);
console.log(failed ? `${failed} failed` : 'all held');
process.exit(failed ? 1 : 0);
