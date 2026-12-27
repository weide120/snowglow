import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { LIFT_ORDER } from '../../src/sim/liftTypes';

// Rebuilding a lift as another kind: prices, what is refused, undo, and that people ride the new one.
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const s = new Session(resort, seed);
s.fitFleet();
const k = (v: number) => `${Math.round(v / 1000)}k`;
for (const l of resort.lifts) {
  console.log(`${l.name} (${l.type}, id ${l.id}, cost ${k(l.cost)}, ${l.capacity}/h, ${Math.round(l.length)} m):`);
  for (const t of LIFT_ORDER) {
    if (t === l.type) continue;
    const up = resort.planUpgrade(l, t);
    console.log(`   as ${t}: new ${k(up.plan.cost)}, credit ${k(up.credit)}, pay ${k(up.cost)}, ${up.plan.capacity}/h, towers ${up.plan.towers.length} ${up.plan.issues.join('; ')}`);
  }
}
const first = resort.lifts[0];
const before = { type: first.type, cap: first.capacity, id: first.id, name: first.name };
const up = resort.upgradeLift(first.id, 'chair6');
console.log('upgraded', before, '->', up ? { type: up.type, cap: up.capacity, id: up.id, name: up.name, at: resort.lifts.indexOf(up) } : null);
s.people.rebuild();
s.clock.speed = 1;
let said = 0;
for (let t = 0; s.clock.day <= 1 && t < 2_000_000; t++) {
  s.step(2);
  if (!said && s.clock.hour > 14) {
    said = 1;
    const p = s.people;
    console.log(`day 1 14:00: on the mountain ${p.guests.length}; ` + resort.lifts.map((l) => `${l.name} ${l.type} rides ${p.lifts.get(l.id)!.ridesToday}`).join(' | '));
  }
}
const saved = JSON.parse(JSON.stringify(resort.serialize()));
console.log('saved lift types', saved.lifts.map((l: any) => `${l.name}:${l.type}`).join(', '));
console.log('undo:', resort.undo(), '->', resort.lifts.map((l) => `${l.name}:${l.type}:${l.id}`).join(', '));
