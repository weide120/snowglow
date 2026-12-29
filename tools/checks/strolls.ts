/**
 * A summer crowd around a hut below a top station, with a piste, a long path and a queue for the ride
 * down: nobody walks round and round, on the way home or before it, and the long path is walked too,
 * part of the way and back by those who have no time for all of it.
 * Run: pnpm dlx tsx tools/checks/strolls.ts [mountain]
 */
import { Session } from '../../src/game/session';
import { scatterWorld } from '../../src/gen/scatter';
import { generateWorld } from '../../src/gen/terrain';
import { FEET, NetEdge } from '../../src/sim/network';
import { Guest } from '../../src/sim/people';
import { Resort } from '../../src/sim/resort';

const seed = Number(process.argv[2] ?? 7);
const CROWD = 6;
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const s = new Session(resort, seed);
const p = s.people;
s.jumpToSummer();
s.step(0.01);
const boosts = resort.boosts.bind(resort);
resort.boosts = () => {
  const b = boosts();
  b.walkers += CROWD;
  return b;
};

const lift = resort.lifts.find((l: any) => l.type !== 'drag' && l.summer) ?? resort.lifts.find((l: any) => l.type !== 'drag');
const top = lift.stations[lift.stations.length - 1];
// the piste that leaves from the top station
let piste: any = null;
for (const r of resort.runs) if (Math.hypot(r.line[0] - top.x, r.line[2] - top.z) < 80 && (!piste || r.length > piste.length)) piste = r;
if (!piste) throw new Error('no piste from the top');
console.log(`lift ${lift.name} (${lift.type}); piste ${piste.name}, ${piste.length.toFixed(0)} m, summer use ${piste.summerUse}`);

// a hut beside the piste, some 100 m below the station
let hut: any = null;
for (const i of [6, 7, 8, 5, 9, 10, 11, 12]) {
  const j = Math.min(piste.count - 1, i + 1);
  const tx = piste.line[j * 3] - piste.line[i * 3];
  const tz = piste.line[j * 3 + 2] - piste.line[i * 3 + 2];
  const tl = Math.hypot(tx, tz) || 1;
  for (const side of [1, -1]) {
    const off = piste.width / 2 + 34;
    const plan = resort.planBuilding('hut', piste.line[i * 3] - (tz / tl) * off * side, piste.line[i * 3 + 2] + (tx / tl) * off * side);
    if (plan.issues.length) continue;
    hut = resort.addBuilding(plan, { name: 'Hütte' });
    console.log(`hut ${Math.hypot(hut.x - top.x, hut.z - top.z).toFixed(0)} m from the top station, ${off.toFixed(0)} m from the piste's middle; tied to run ${plan.runId}, lift ${plan.liftId}`);
    break;
  }
  if (hut) break;
}
if (!hut) throw new Error('no place for the hut');

// a long trail from far off that ends beside the hut, on the side away from the piste
const near = Resort.nearestOn(piste, hut.x, hut.z);
const ax = (hut.x - near.x) / Math.max(1, near.d);
const az = (hut.z - near.z) / Math.max(1, near.d);
let best: any = null;
for (const endOff of [55, 65, 45]) {
  for (let a = 0; a < 36; a++) {
    const dx = Math.sin((a / 36) * Math.PI * 2);
    const dz = Math.cos((a / 36) * Math.PI * 2);
    // away from the piste only
    if (dx * ax + dz * az > -0.3) continue;
    for (const len of [1800, 1500, 1100, 800]) {
      const ex = hut.x + ax*endOff*0.6 - az*endOff*0.8;
      const ez = hut.z + az*endOff*0.6 + ax*endOff*0.8;
      const pts: number[] = [];
      for (let k = 5; k >= 1; k--) {
        const f = k / 5;
        const sd = k % 2 ? 1 : -1;
        pts.push(ex + dx * len * f - dz * sd * 70, ez + dz * len * f + dx * sd * 70);
      }
      pts.push(ex, ez);
      const plan = resort.planTrail(pts);
      if (plan.issues.length) continue;
      if (!best || plan.length > best.plan.length) best = { plan, pts };
    }
  }
  if (best) break;
}
if (!best) throw new Error('no trail could be laid');
const trail = resort.addTrail(best.plan, { name: 'Langer Weg' });
const e = trail.count - 1;
console.log(`trail ${best.plan.length} m, ${best.plan.difficulty}; its end ${Math.hypot(trail.line[e * 3] - hut.x, trail.line[e * 3 + 2] - hut.z).toFixed(0)} m from the hut, ${Resort.nearestOn(piste, trail.line[e * 3], trail.line[e * 3 + 2]).d.toFixed(0)} m from the piste`);
// another hut at its far end
for (let a = 0; a < 16; a++) {
  const plan = resort.planBuilding('hut', trail.line[0] + Math.sin((a / 16) * Math.PI * 2) * 40, trail.line[2] + Math.cos((a / 16) * Math.PI * 2) * 40);
  if (plan.issues.length) continue;
  resort.addBuilding(plan, { name: 'Almhütte' });
  console.log('a second hut at the trail\'s far end');
  break;
}
s.step(0.01);

const day = s.clock.day;
while (s.clock.day === day) s.step(2);
type Way = { go: Map<string, number>; paths: number };
const ways = new Map<number, Way>();
let long = 0;
let turned = 0;
const inner = p as unknown as { take(g: Guest, e: NetEdge): void };
const take = inner.take.bind(p);
inner.take = (g, e) => {
  if (g.kind === FEET) {
    const w = ways.get(g.id) ?? { go: new Map<string, number>(), paths: 0 };
    ways.set(g.id, w);
    if (e.kind === 'run') {
      const key = `${e.from}>${e.to}`;
      w.go.set(key, (w.go.get(key) ?? 0) + 1);
      if (e.run === trail && e.length > 250) {
        long++;
        if (g.turnOn === e) turned++;
      }
    }
  }
  take(g, e);
};
const today = s.clock.day;
while (s.clock.day === today) s.step(2);
let bad = 0;
const ok = (good: boolean, what: string): void => {
  if (!good) bad++;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`);
};
const most = [...ways.values()].map((w) => Math.max(0, ...w.go.values()));
const round = most.filter((n) => n >= 3).length;
ok(ways.size > 200, `${ways.size} people on foot`);
ok(round <= ways.size * 0.005, `the same stretch the same way three times or more: ${round} of them, the most ${Math.max(...most)} times`);
ok(long > ways.size * 0.1, `long stretches of the path walked ${long} times, ${turned} of those part of the way and back`);
process.exit(bad ? 1 : 0);
