import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// One avalanche by day onto an open run with people on it: who is caught, what it costs, how long
// the run stays shut; and that a game saved with the run buried loads the same.
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;
const r1 = new Resort(world, density);
r1.buildStarter();
const av = r1.avalanches;
av.refresh(r1);
const path = av.paths.filter((p) => p.runs.length).sort((a, b) => a.minSize - b.minSize)[0];
if (!path) {
  console.log(`seed ${seed}: no avalanche path reaches the starter resort`);
  process.exit(0);
}
const run = path.runs[0].run;
const s1 = new Session(r1, seed);
const told: string[] = [];
s1.news = (t) => told.push(`d${s1.clock.day} ${s1.clock.hour.toFixed(1)} ${t}`);
s1.clock.speed = 1;
while (s1.clock.day < 3 || s1.clock.hour < 11) s1.step(1);
const on = () => s1.people.guests.filter((g: any) => g.run === run.id || g.runId === run.id).length;
const before = { rating: s1.people.rating, out: s1.people.guests.length, cost: s1.economy.today.cost.avalanche ?? 0 };
const flat0 = world.cleared.reduce((a, v) => a + v, 0);
console.log(`seed ${seed}: ${path.name} (${path.area.toFixed(1)} ha) reaches ${run.name} from size ${path.minSize}; day ${s1.clock.day} at ${s1.clock.hour.toFixed(1)}: ${before.out} people out, rating ${before.rating.toFixed(1)}`);
const out = (s1 as any).slide(path, 4, false);
(s1 as any).ropes(true);
console.log(`   a size 4 slide: caught ${out.caught}, runs ${out.runs.join(', ') || '–'}, towers ${out.towers}, houses ${out.buildings.join(', ') || '–'}, cost ${Math.round(out.cost)}; rating ${before.rating.toFixed(1)} → ${s1.people.rating.toFixed(1)}; people out ${before.out} → ${s1.people.guests.length}; trees flattened on ${((world.cleared.reduce((a, v) => a + v, 0) - flat0) * 64 / 10_000).toFixed(1)} ha`);
const c = av.closureOn(run);
console.log(`   ${run.name}: ${c ? `${c.buried ? 'buried' : 'roped'} until day ${Math.floor(c.until)} ${((c.until % 1) * 24).toFixed(1)} h` : 'open'}; closures ${av.closures.length}`);
// that evening: save, load, and run both to the end of the next day
while (s1.clock.hour < 22) s1.step(1);
const save = JSON.parse(JSON.stringify({ ...r1.serialize(), game: s1.serialize() }));
const r2 = new Resort(world, density);
r2.restore(save);
const s2 = new Session(r2, seed);
s2.restore(save.game);
s2.warmUp();
s2.clock.speed = 1;
console.log(`   loaded: closures ${r2.avalanches.closures.length}, ${run.name} ${r2.avalanches.closureOn(r2.runs.find((r) => r.id === run.id)!) ? 'shut' : 'open'}`);
const end = (s: Session, r: Resort) => {
  let opened = '';
  for (let k = 0; k < 2; k++) {
    while (!s.step(1).newDay) {
      if (!opened && !r.avalanches.closureOn(r.runs.find((x) => x.id === run.id)!)) opened = `d${s.clock.day} ${s.clock.hour.toFixed(1)}`;
    }
  }
  const b = s.economy.days[s.economy.days.length - 1];
  const a = s.economy.days[s.economy.days.length - 2];
  return { opened, visitors: [a.visitors, b.visitors], avalanche: [Math.round(a.cost.avalanche ?? 0), Math.round(b.cost.avalanche ?? 0)], profit: [Math.round(sum(a.inc) - sum(a.cost)), Math.round(sum(b.inc) - sum(b.cost))] };
};
const sum = (o: Record<string, number>) => Object.values(o).reduce((x, y) => x + y, 0);
console.log('   original:', JSON.stringify(end(s1, r1)));
console.log('   loaded:  ', JSON.stringify(end(s2, r2)));
for (const t of told.filter((x) => /valanche|buried|cleared|caught/.test(x))) console.log('      ' + t);
void on;
