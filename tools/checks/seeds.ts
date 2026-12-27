import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { sumOf } from '../../src/sim/economy';

// does every mountain give a playable start? one line a seed, problems flagged
const from = Number(process.argv[2] ?? 1);
const to = Number(process.argv[3] ?? 30);
const list = process.argv[4] ? process.argv[4].split(',').map(Number) : null;
const seeds = list ?? Array.from({ length: to - from + 1 }, (_, i) => from + i);
let bad = 0;
for (const seed of seeds) {
  try {
    const world = generateWorld(seed);
    const resort = new Resort(world, scatterWorld(world).forestDensity);
    resort.buildStarter();
    const s = new Session(resort, seed);
    // as a new game does: a fleet that fits the starter runs
    s.fitFleet();
    let rescued = 0;
    s.news = (t) => {
      if (t.includes('ski patrol fetched')) rescued++;
    };
    s.clock.speed = 1;
    let d = 0;
    while (d < 2) if (s.step(1).newDay) d++;
    const b = s.economy.days[1];
    const profit = sumOf(b.inc) - sumOf(b.cost);
    const cls = ['g', 'b', 'r', 'k'];
    const flags: string[] = [];
    if (resort.runs.length < 2) flags.push('FEW RUNS');
    if (resort.lifts.length < 1) flags.push('NO LIFT');
    if (b.visitors < 250) flags.push('FEW VISITORS');
    if (profit < 0) flags.push('LOSS');
    if (rescued) flags.push(`RESCUES ${rescued}`);
    // (the round forms are low by nature: a dome, the fells)
    if (world.summit.y - world.village.y < (world.shape === 'dome' || world.shape === 'fells' ? 780 : 900)) flags.push('LOW');
    if (flags.length) bad++;
    console.log(
      `seed ${String(seed).padStart(5)}: village ${Math.round(world.village.y)} summit ${Math.round(world.summit.y)} | lifts ${resort.lifts.map((l) => `${l.type}→${Math.round(l.top.y)}`).join(' ')} | runs ${resort.runs.map((r) => `${cls[r.cls]}${Math.round(r.length)}`).join(' ')} | day 2: ${b.visitors} visitors, mood ${Math.round(s.people.history[1].mood)}, profit ${Math.round(profit / 100) / 10}k ${flags.length ? '  <<< ' + flags.join(', ') : ''}`,
    );
  } catch (err) {
    bad++;
    console.log(`seed ${seed}: THREW ${(err as Error).message}`);
  }
}
console.log(`${bad} of ${seeds.length} flagged`);
