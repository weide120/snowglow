import { generateWorld, shapeOf } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { extractRoute, routeField, smoothPath } from '../../src/gen/route';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { sumOf } from '../../src/sim/economy';

// The mountain with its village on top, played as its first hours go: nobody comes until a car
// park stands by the valley road; then a lift from it to the shoulder below the village and a
// run back down make a resort. Shows what each step costs and what the first days bring.
const seeds = (process.argv[2] ?? '10009,10019,10029').split(',').map(Number);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
for (const seed of seeds) {
  const world = generateWorld(seed);
  console.log(`\nseed ${seed} (${shapeOf(seed)}): valley ${Math.round(world.village.y)} m, village on the mountain at ${Math.round(world.hamlet?.y ?? 0)} m, summit ${Math.round(world.summit.y)} m, road ${Math.round((world.road.length / 2) * 6)} m long`);
  if (!world.hamlet) {
    say(false, 'no village on the mountain');
    continue;
  }
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  const news: string[] = [];
  s.news = (t) => news.push(t);
  s.clock.speed = 1;
  say(resort.lifts.length === 0 && resort.runs.length === 0, `handed over bare: ${resort.lifts.length} lifts, ${resort.runs.length} runs, € ${Math.round(s.economy.cash / 1000)}k in the bank`);
  while (!(s.clock.day === 1 && s.clock.hour >= 13)) s.step(2);
  say(s.people.today.visitors === 0, `without a car park: ${s.people.today.visitors} visitors by one o'clock`);

  // a car park beside the road, near the meadow
  const up = world.uphill;
  const site = { x: world.village.x, z: world.village.z };
  let park: ReturnType<Resort['planBuilding']> | null = null;
  for (let ring = 0; ring <= 400 && !park; ring += 40) {
    for (let a = 0; a < 6.28 && !park; a += 0.4) {
      const p = resort.planBuilding('parking', site.x + Math.cos(a) * ring, site.z + Math.sin(a) * ring);
      if (!p.issues.length) park = p;
    }
  }
  const far = resort.planBuilding('parking', world.hamlet.x - up.x * 400, world.hamlet.z - up.z * 400);
  say(far.issues.length > 0, `a car park up by the village is refused: ${far.issues[0] ?? 'ACCEPTED'}`);
  if (!park) {
    say(false, 'no place for a car park near the meadow');
    continue;
  }
  const built = resort.addBuilding(park);
  say(Math.hypot(world.village.x - built.x, world.village.z - built.z) < 1, `car park ${Math.round(Math.hypot(built.x - site.x, built.z - site.z))} m from the meadow, ${Math.round(resort.roadDistance(built.x, built.z))} m from the road: the resort begins there (€ ${Math.round(park.cost / 1000)}k)`);
  s.economy.cash -= park.cost;

  // a lift from beside it to the shoulder below the village
  const top0 = { x: world.hamlet.x - up.x * 250, z: world.hamlet.z - up.z * 250 };
  let lift: ReturnType<Resort['planLift']> | null = null;
  let type = '';
  outer: for (const t of ['gondola', 'chair4'] as const) {
    for (const off of [70, 110, 150, 190]) {
      for (let a = 0; a < 6.28; a += 0.5) {
        for (const tr of [0, 40, 80]) {
          for (let ta = 0; ta < 6.28; ta += tr ? 0.8 : 7) {
            const p = resort.planLift(t, [{ x: built.x + Math.cos(a) * off, z: built.z + Math.sin(a) * off }, { x: top0.x + Math.cos(ta) * tr, z: top0.z + Math.sin(ta) * tr }]);
            if (!p.issues.length) {
              lift = p;
              type = t;
              break outer;
            }
          }
        }
      }
    }
  }
  if (!lift) {
    const p = resort.planLift('gondola', [{ x: built.x + up.x * 110, z: built.z + up.z * 110 }, top0]);
    say(false, `no lift line from the car park to the shoulder: ${p.issues.join(' | ')}`);
    continue;
  }
  const l = resort.addLift(lift);
  s.economy.cash -= lift.cost;
  say(true, `${type} to the shoulder: ${Math.round(l.length)} m long, ${Math.round(l.top.y - l.base.y)} m up, top ${Math.round(Math.hypot(l.top.x - world.hamlet.x, l.top.z - world.hamlet.z))} m from the church (€ ${Math.round(lift.cost / 1000)}k)`);

  // a run home, routed as a piste designer would: easy ground at a blue pitch
  const base = { x: built.x + up.x * 60, z: built.z + up.z * 60 };
  const field = routeField(world.heights, world.grid, world.cell, base, 0.165, null, 70, 0.205);
  const route = smoothPath(extractRoute(field, { x: l.top.x - up.x * 40, z: l.top.z - up.z * 40 }), 6);
  const points: number[] = [];
  for (let p = 0; p < route.length / 2; p += 16) points.push(route[p * 2], route[p * 2 + 1]);
  points.push(route[route.length - 2], route[route.length - 1]);
  const plan = resort.planRun(points, 56);
  if (plan.issues.length) {
    say(false, `the run home cannot be laid: ${plan.issues.join(' | ')}`);
    continue;
  }
  const run = resort.addRun(plan, { name: 'Pilgerweg' });
  say(true, `a run home: ${Math.round(run.length)} m, ${['green', 'blue', 'red', 'black'][run.cls]}, steepest ${Math.round(run.maxGrade * 100)} %`);
  s.fitFleet();
  say(s.economy.cash > 0, `after car park and lift: € ${Math.round(s.economy.cash / 1000)}k left`);

  news.length = 0;
  let rescued = 0;
  while (s.clock.day < 5) {
    const r0 = s.people.today.rescued;
    const d0 = s.clock.day;
    s.step(2);
    if (s.clock.day === d0) rescued += s.people.today.rescued - r0;
  }
  const days = s.economy.days.slice(-3);
  const vis = days.map((d) => d.visitors);
  const profit = days.map((d) => Math.round((sumOf(d.inc) - sumOf(d.cost)) / 100) / 10);
  say(Math.min(...vis) > 150, `days 2 to 4: ${vis.join(', ')} visitors; profit ${profit.map((p) => `${p}k`).join(', ')}; ${rescued} rescued`);
  say(s.economy.pilgrims.n > 0, `rode up to see the village on day 4: ${s.economy.pilgrims.n}, paying € ${Math.round(s.economy.pilgrims.income)}`);

  // saved and loaded on a mountain made afresh: the resort still begins at its car park
  const saved = JSON.parse(JSON.stringify({ ...resort.serialize(), game: s.serialize() }));
  const world2 = generateWorld(seed);
  const resort2 = new Resort(world2, scatterWorld(world2).forestDensity);
  resort2.restore(saved);
  const s2 = new Session(resort2, seed);
  s2.restore(saved.game);
  say(resort2.hasArrival && Math.hypot(world2.village.x - built.x, world2.village.z - built.z) < 1 && resort2.lifts.length === 1 && resort2.runs.length === 1, `loaded again: begins at the car park (${Math.round(Math.hypot(world2.village.x - built.x, world2.village.z - built.z))} m off), ${resort2.lifts.length} lift, ${resort2.runs.length} run, € ${Math.round(s2.economy.cash / 1000)}k`);
  // with the car park closed, or gone, nobody can come
  resort2.setBuilding(resort2.buildings[0].id, { open: false });
  say(!resort2.hasArrival, 'car park closed: no way in');
}
console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
