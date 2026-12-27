import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

const seed = 7;
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;
const r1 = new Resort(world, density);
r1.buildStarter();
const s1 = new Session(r1, seed);
s1.clock.speed = 1;
while (s1.clock.day < 3 || s1.clock.hour < 22) s1.step(1);
const save = JSON.parse(JSON.stringify({ ...r1.serialize(), game: s1.serialize() }));
const r2 = new Resort(world, density);
r2.restore(save);
const s2 = new Session(r2, seed);
s2.restore(save.game);
s2.warmUp();
s2.clock.speed = 1;
const end = (s: Session) => {
  while (!s.step(1).newDay);
  const b = s.economy.days[s.economy.days.length - 1];
  return { inc: Object.fromEntries(Object.entries(b.inc).map(([k, v]) => [k, Math.round(v)])), cost: Object.fromEntries(Object.entries(b.cost).map(([k, v]) => [k, Math.round(v)])) };
};
console.log('saved today:', JSON.stringify(save.game.economy.today.cost), JSON.stringify(save.game.economy.hours));
console.log('original:', JSON.stringify(end(s1)));
console.log('loaded:  ', JSON.stringify(end(s2)));
