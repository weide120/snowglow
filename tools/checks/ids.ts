import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// numbers survive a save; a new run after loading counts for the goal, the starter lifts do not
const seed = 7;
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;
const r1 = new Resort(world, density);
r1.buildStarter();
const s1 = new Session(r1, seed);
const ids = (r: Resort) => `lifts ${r.lifts.map((l) => l.id)} runs ${r.runs.map((x) => x.id)} buildings ${r.buildings.map((b) => b.id)}`;
console.log('new game:      ', ids(r1), 'baseId', s1.goals.baseId);
// a snack bar by the second run
const run = r1.runs[1];
let built = false;
for (let k = 6; k < run.count - 4 && !built; k += 3) {
  for (const off of [30, -30, 40, -40]) {
    const p = r1.planBuilding('kiosk', run.line[k * 3] + off, run.line[k * 3 + 2]);
    if (!p.issues.length) {
      r1.addBuilding(p);
      built = true;
      break;
    }
  }
}
s1.clock.speed = 1;
for (let i = 0; i < 5; i++) s1.step(1);
console.log('after a kiosk: ', ids(r1), 'goals', Object.keys(s1.goals.done));
const save = JSON.parse(JSON.stringify({ ...r1.serialize(), game: s1.serialize() }));
const r2 = new Resort(world, density);
r2.restore(save);
const s2 = new Session(r2, seed);
s2.restore(save.game);
s2.clock.speed = 1;
for (let i = 0; i < 5; i++) s2.step(1);
console.log('after loading: ', ids(r2), 'baseId', s2.goals.baseId, 'goals', Object.keys(s2.goals.done));
// a new run after loading
const top = r2.lifts[0].top;
const v = world.village;
const plan = r2.planRun([top.x + 60, top.z + 40, (top.x + v.x) / 2 + 220, (top.z + v.z) / 2, v.x + 160, v.z - 260], 36);
console.log('  run plan issues:', plan.issues);
if (!plan.issues.length) r2.addRun(plan);
for (let i = 0; i < 5; i++) s2.step(1);
console.log('after a run:   ', ids(r2), 'goals', Object.keys(s2.goals.done));
