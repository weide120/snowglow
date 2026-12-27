import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { sumOf } from '../../src/sim/economy';

const seeds = (process.argv[2] ?? '7').split(',').map(Number);
const days = Number(process.argv[3] ?? 40);
const verbose = process.argv.includes('-v');
for (const seed of seeds) {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const s = new Session(resort, seed);
  // as a new game does: a fleet that fits the starter runs
  s.fitFleet();
  const w = s.weather;
  const news: string[] = [];
  s.news = (t) => {
    if (!t.startsWith('Yesterday')) news.push(`d${s.clock.day} ${t}`);
  };
  s.clock.speed = 1;
  const v = world.village.y;
  const top = Math.max(...resort.lifts.map((l) => l.top.y));
  console.log(`\n=== seed ${seed}: village ${Math.round(v)} m, top station ${Math.round(top)} m, mid ${Math.round(s.midAltitude)} m; runs ${resort.runs.map((r) => `${r.name} ${Math.round(r.line[1])}→${Math.round(r.line[(r.count - 1) * 3 + 1])}`).join(', ')}`);
  let d = 0;
  let stopHours = 0;
  let maxWind = 0;
  let minT = 99;
  let maxT = -99;
  let snowed = 0;
  let lastDepth = w.depthAt(s.midAltitude);
  const t0 = performance.now();
  const totals = { visitors: 0, profit: 0, stop: 0, shutDays: 0 };
  while (d < days) {
    const before = s.clock.hour;
    const tick = s.step(1);
    let dh = s.clock.hour - before;
    if (dh < 0) dh += 24;
    if (s.clock.open) for (const l of resort.lifts) if (l.status === 'wind') stopHours += dh;
    maxWind = Math.max(maxWind, w.wind);
    minT = Math.min(minT, w.temp);
    maxT = Math.max(maxT, w.temp);
    if (tick.newDay) {
      d++;
      const b = s.economy.days[s.economy.days.length - 1];
      const p = s.people.history[s.people.history.length - 1];
      const day = w.day(s.clock.day - 1);
      const depth = w.depthAt(s.midAltitude);
      snowed = depth - lastDepth;
      lastDepth = depth;
      const shut = resort.runs.filter((r) => r.shutLength > 0).map((r) => `${r.name} ${Math.round(r.shutLength)}m`);
      totals.visitors += b.visitors;
      totals.profit += sumOf(b.inc) - sumOf(b.cost);
      totals.stop += stopHours;
      if (shut.length) totals.shutDays++;
      if (verbose || d <= 40)
        console.log(
          `d${String(day.day).padStart(2)} ${day.regime.padEnd(6)} T ${minT.toFixed(0).padStart(3)}..${maxT.toFixed(0).padStart(3)} wind ${Math.round(maxWind).toString().padStart(2)} | snow valley ${w.depthAt(v).toFixed(0).padStart(3)} mid ${depth.toFixed(0).padStart(3)} (${snowed >= 0 ? '+' : ''}${snowed.toFixed(0)}) top ${w.depthAt(top).toFixed(0).padStart(3)} line ${Math.round(w.snowLine)} | visitors ${String(b.visitors).padStart(4)} pull ${s.weatherPull.toFixed(2)} mood ${p ? p.mood.toFixed(0) : '-'} | lifts stopped ${stopHours.toFixed(1)} h${shut.length ? ' | SHUT ' + shut.join(', ') : ''} | profit ${Math.round((sumOf(b.inc) - sumOf(b.cost)) / 100) / 10}k`,
        );
      stopHours = 0;
      maxWind = 0;
      minT = 99;
      maxT = -99;
    }
  }
  console.log(`totals over ${days} days: visitors ${totals.visitors}, profit ${Math.round(totals.profit / 1000)}k, lift-hours lost to wind ${totals.stop.toFixed(0)}, days with shut runs ${totals.shutDays}, cash ${Math.round(s.economy.cash / 1000)}k (${Math.round(performance.now() - t0)} ms)`);
  console.log('news:\n  ' + news.slice(0, 60).join('\n  '));
}
