import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { sumOf } from '../../src/sim/economy';

// Night skiing: the same three days with and without floodlights on the starter runs.
const seed = Number(process.argv[2] ?? 7);
const lightNames = (process.argv[3] ?? 'Panorama').split(',');
const days = Number(process.argv[4] ?? 3);

const play = (lit: boolean) => {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  let fitted = 0;
  if (lit) {
    for (const r of resort.runs) {
      if (!lightNames.includes(r.name) && lightNames[0] !== 'all') continue;
      fitted += resort.lightCost(r);
      resort.setRunLights(r.id, { fitted: true, on: true });
    }
  }
  const said: string[] = [];
  s.news = (t) => {
    if (/night|Night|light|snowcats/.test(t)) said.push(`d${s.clock.day} ${t}`);
  };
  s.clock.speed = 1;
  let d = 0;
  let peak = 0;
  let rescued = 0;
  const lines: string[] = [];
  while (d < days) {
    const tick = s.step(1);
    if (s.people.evening) peak = Math.max(peak, s.people.guests.filter((g) => g.evening && g.state !== 5).length);
    if (tick.newDay) {
      const b = s.economy.days[d];
      const h = s.people.history[d];
      rescued += h.rescued;
      lines.push(
        `   day ${d + 1}: ${b.visitors} visitors (${s.lastEvening} of them in the evening, most at once ${peak}), mood ${Math.round(h.mood)}; passes ${Math.round(b.inc.passes ?? 0)}, evening passes ${Math.round(b.inc.evening ?? 0)}, food ${Math.round(b.inc.food ?? 0)}; lifts ${Math.round(b.cost.lifts ?? 0)}, floodlights ${Math.round(b.cost.lights ?? 0)}, grooming ${Math.round(b.cost.grooming ?? 0)}; profit before grants ${Math.round(sumOf(b.inc) - (b.inc.grants ?? 0) - sumOf(b.cost))}`,
      );
      peak = 0;
      d++;
    }
  }
  console.log(lit ? `with floodlights on ${lightNames.join(', ')} (fitting € ${Math.round(fitted / 1000)}k):` : 'without:');
  for (const l of lines) console.log(l);
  console.log(`   surfaces at the end: ${resort.runs.map((r) => `${r.name} ${Math.round(r.surface * 100)}%`).join(', ')}; rescued ${rescued}`);
  for (const t of said.slice(0, 6)) console.log(`   · ${t}`);
  return s.economy.days.slice(0, days).reduce((a, b) => a + sumOf(b.inc) - (b.inc.grants ?? 0) - sumOf(b.cost), 0);
};
const without = play(false);
const withLights = play(true);
console.log(`profit over ${days} days: without ${Math.round(without)}, with ${Math.round(withLights)}: ${Math.round((withLights - without) / days)} a day more`);

// A game saved in the middle of an evening comes back with the lights on, the skiers out and the snowcats still to go.
{
  const world = generateWorld(seed);
  const density = scatterWorld(world).forestDensity;
  const r1 = new Resort(world, density);
  r1.buildStarter();
  const s1 = new Session(r1, seed);
  s1.fitFleet();
  for (const r of r1.runs) if (lightNames.includes(r.name) || lightNames[0] === 'all') r1.setRunLights(r.id, { fitted: true, on: true });
  s1.clock.speed = 1;
  while (s1.clock.day < 2 || s1.clock.hour < 19.5) s1.step(1);
  const out = (s: Session) => s.people.guests.filter((g) => g.evening && g.state !== 5).length;
  const save = JSON.parse(JSON.stringify({ ...r1.serialize(), game: s1.serialize() }));
  const r2 = new Resort(world, density);
  r2.restore(save);
  const s2 = new Session(r2, seed);
  s2.restore(save.game);
  s2.warmUp();
  s2.clock.speed = 1;
  console.log(`saved at ${s1.clock.hour.toFixed(2)} with ${out(s1)} out under the lights; loaded: evening ${s2.people.evening}, ${out(s2)} out, lit runs ${r2.runs.filter((r) => r.lights && r.lightsOn).map((r) => r.name).join(', ')}`);
  const end = (s: Session) => {
    while (!s.step(1).newDay);
    const b = s.economy.days[s.economy.days.length - 1];
    return `evening passes ${Math.round(b.inc.evening ?? 0)}, floodlights ${Math.round(b.cost.lights ?? 0)}, grooming ${Math.round(b.cost.grooming ?? 0)}, surfaces ${s.resort.runs.map((r) => Math.round(r.surface * 100)).join('/')}`;
  };
  console.log(`   original to midnight: ${end(s1)}`);
  console.log(`   loaded to midnight:   ${end(s2)}`);
}
