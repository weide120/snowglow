/**
 * People who came to ski and stand at the bottom (just arrived, or out of a hut by the end of a run) go
 * straight to a lift: they do not walk up beside a piste, put their skis on there and ski its last
 * stretch down to a lift they could have walked to sooner.
 * Run: pnpm dlx tsx tools/checks/arrivals.ts [mountain]
 */
import { Session } from '../../src/game/session';
import { scatterWorld } from '../../src/gen/scatter';
import { generateWorld } from '../../src/gen/terrain';
import { NetEdge, SKI } from '../../src/sim/network';
import { Guest } from '../../src/sim/people';
import { Resort } from '../../src/sim/resort';

const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const lift = resort.lifts.find((l) => l.type.startsWith('chair'));
if (!lift || !resort.runs.length) {
  console.log('This mountain starts with no chairlift and run; arrivals are checked on the mountains that do.');
  process.exit(0);
}
// a hut by the lower end of the longest run
const run = resort.runs.slice().sort((a, b) => b.length - a.length)[0];
let hut = false;
for (const back of [30, 45, 20, 60]) {
  for (const side of [1, -1]) {
    for (const off of [30, 45, 60]) {
      if (hut) continue;
      const i = Math.max(1, run.count - 1 - back) * 3;
      const tx = run.line[i + 3] - run.line[i];
      const tz = run.line[i + 5] - run.line[i + 2];
      const o = ((run.width / 2 + off) * side) / (Math.hypot(tx, tz) || 1);
      const plan = resort.planBuilding('hut', run.line[i] - tz * o, run.line[i + 2] + tx * o);
      if (plan.issues.length) continue;
      resort.addBuilding(plan, { name: 'Hut' });
      hut = true;
    }
  }
}
const s = new Session(resort, seed);
s.fitFleet();
s.clock.speed = 1;
const p = s.people;
const inner = p as unknown as { take(g: Guest, e: NetEdge): void; stamp: number[]; gen: number; wtime: number[] };
const take = inner.take.bind(p);
let walks = 0;
let detours = 0;
inner.take = (g, e) => {
  const last = g.path[0];
  if (g.kind === SKI && !g.goingHome && e.kind === 'walk') {
    walks++;
    if (last?.kind === 'run' && inner.stamp[last.to] === inner.gen) {
      const from = p.net.nodes[last.from];
      const rise = world.heightAt(from.x, from.z) - world.heightAt(g.x, g.z);
      if (rise > 3 && inner.wtime[last.to] <= inner.wtime[last.from] + last.time) detours++;
    }
  }
  take(g, e);
};
while (s.clock.hour < 14) s.step(0.5);
const good = walks > 100 && detours === 0;
console.log(`${good ? 'ok  ' : 'FAIL'} ${walks} walks on the way to a lift or a run${hut ? ', with a hut by the end of a run' : ''}: ${detours} of them up beside a piste for its last stretch`);
process.exit(good ? 0 : 1);
