import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// what a player who builds nothing reaches, and that a save carries the goals over
const seeds = (process.argv[2] ?? '7').split(',').map(Number);
const days = Number(process.argv[3] ?? 42);
for (const seed of seeds) {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const s = new Session(resort, seed);
  // as a new game does: a fleet that fits the starter runs
  s.fitFleet();
  const news: string[] = [];
  s.news = (t) => {
    if (t.startsWith('Goal') || t.includes('is over') || t.startsWith('December to April')) news.push(`d${s.clock.day} ${t}`);
  };
  s.clock.speed = 1;
  let d = 0;
  while (d < days) if (s.step(1).newDay) d++;
  console.log(`\n=== seed ${seed}: ${days} days, cash ${Math.round(s.economy.cash / 1000)}k, standing "${s.goals.standing}", ${s.goals.count} of ${s.goals.view().length} reached, high line ${s.goals.highLine} m`);
  for (const n of news) console.log('  ' + n);
  console.log('  next:', s.goals.next(4).map((g) => `${g.title} [${Math.round(g.progress * 100)}% ${g.text}]`).join(' | '));
  console.log('  seasons:', JSON.stringify(s.goals.seasons));
  // save and load
  const save = JSON.parse(JSON.stringify({ ...resort.serialize(), game: s.serialize() }));
  const resort2 = new Resort(world, scatterWorld(world).forestDensity);
  resort2.restore(save);
  const s2 = new Session(resort2, seed);
  s2.restore(save.game);
  console.log(`  after loading: ${s2.goals.count} reached, best ${s2.goals.best}, seasons ${s2.goals.seasons.length}, running ${JSON.stringify(s2.goals.running)}`);
  // an old save without goals: nothing is paid twice
  delete save.game.goals;
  const resort3 = new Resort(world, scatterWorld(world).forestDensity);
  resort3.restore(save);
  const s3 = new Session(resort3, seed);
  const cash0 = save.game.economy.cash;
  s3.restore(save.game);
  s3.clock.speed = 1;
  for (let i = 0; i < 50; i++) s3.step(1);
  console.log(`  old save: ${s3.goals.count} counted as reached, grants paid on loading: ${Math.round(s3.economy.today.inc.grants ?? 0)} (cash ${Math.round(cash0)} → ${Math.round(s3.economy.cash)})`);
}
