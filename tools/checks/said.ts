import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// What guests say on the untouched starter resort on day 2 at 15:30, and how the runs are graded.
const list = process.argv[2].includes('-') ? Array.from({ length: Number(process.argv[2].split('-')[1]) - Number(process.argv[2].split('-')[0]) + 1 }, (_, i) => Number(process.argv[2].split('-')[0]) + i) : process.argv[2].split(',').map(Number);
for (const seed of list) {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  while (!(s.clock.day === 2 && s.clock.hour > 15.5)) s.step(1);
  const p = s.people;
  console.log(`seed ${seed}: visitors ${p.today.visitors}, rating ${Math.round(p.rating)}`);
  for (const r of resort.runs) {
    const step = r.length / (r.count - 1);
    const per = Math.round(120 / step);
    const row: string[] = [];
    for (let i = 0; i + per < r.count; i += per) row.push((((r.line[i * 3 + 1] - r.line[(i + per) * 3 + 1]) / (per * step)) * 100).toFixed(0));
    const edges = p.net.edges.filter((e) => e.kind === 'run' && e.run === r).map((e) => `${['g', 'b', 'r', 'k'][e.cls]}${Math.round(e.length)}`);
    console.log(`  ${r.name} ${['green', 'blue', 'red', 'black'][r.cls]} ${Math.round(r.length)} m, max ${(r.maxGrade * 100).toFixed(0)} %, ×${p.runToday.get(r.id) ?? 0}; stretches ${edges.join(' ')}; % per 120 m: ${row.join(' ')}`);
  }
  console.log(`  lifts: ${resort.lifts.map((l) => { const lr = p.lifts.get(l.id)!; return `${l.name} rides ${lr.ridesToday} wait ${lr.waitN ? Math.round(lr.waitSum / lr.waitN) : 0}s`; }).join(' | ')}`);
  console.log(`  said: ${p.topThoughts(10).map((t) => `${t.count}× ${t.text}`).join(' | ')}`);
}
