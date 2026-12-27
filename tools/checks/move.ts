import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, BuildingKind, BuildingPlan, Resort } from '../../src/sim/resort';

// Moving a house: it keeps its number, name and settings, costs a small share of its price, and
// one undo puts it back. Also: how close to a station, a piste and another house each kind may stand.
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const chair = resort.lifts.find((l) => l.type !== 'drag')!;
const spot = (kind: BuildingKind, cx: number, cz: number, moving = -1, from = 0): BuildingPlan | null => {
  for (let r = from; r <= 900; r += 6) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / 12));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const p = resort.planBuilding(kind, cx + Math.cos(a) * r, cz + Math.sin(a) * r, undefined, moving);
      if (!p.issues.length) return p;
    }
  }
  return null;
};
const first = spot('hut', chair.top.x, chair.top.z)!;
const hut = resort.addBuilding(first);
resort.setBuilding(hut.id, { open: false, price: 2 });
const depth = resort.undoDepth;
const there = spot('hut', chair.top.x, chair.top.z, hut.id, 120)!;
const moved = resort.moveBuilding(hut.id, there)!;
console.log(`seed ${seed}: ${hut.name} built ${Math.round(Math.hypot(hut.x - chair.top.x, hut.z - chair.top.z))} m from the top of ${chair.name}; moving it costs ${resort.moveCost('hut')} of ${BUILDING_TYPES.hut.cost}`);
console.log(`   moved ${Math.round(Math.hypot(moved.x - hut.x, moved.z - hut.z))} m: same number ${moved.id === hut.id}, same name ${moved.name === hut.name}, still closed ${moved.open === false}, prices kept ${moved.price === 2}, houses ${resort.buildings.length}, steps to undo ${resort.undoDepth - depth}`);
const onto = resort.planBuilding('hut', hut.x + 3, hut.z + 2, undefined, hut.id);
console.log(`   a step from where it stood: ${onto.issues.length ? onto.issues.join('; ') : 'allowed (it is not in its own way)'}`);
const label = resort.undo();
const back = resort.buildings.find((b) => b.id === hut.id)!;
console.log(`   undo "${label}": back where it was ${Math.hypot(back.x - hut.x, back.z - hut.z) < 0.01}, houses ${resort.buildings.length}`);
// how near things may stand now
for (const kind of ['kiosk', 'hut', 'restaurant', 'patrol', 'garage'] as BuildingKind[]) {
  const p = spot(kind, chair.top.x, chair.top.z);
  const q = p ? (() => {
    const b = resort.addBuilding(p, { record: false });
    const s = spot('kiosk', b.x, b.z);
    const d = s ? Math.hypot(s.x - b.x, s.z - b.z) : NaN;
    resort.removeBuilding(b.id, false);
    return d;
  })() : NaN;
  console.log(`   ${kind.padEnd(10)} radius ${BUILDING_TYPES[kind].radius} m: nearest place to the top station ${p ? Math.round(Math.hypot(p.x - chair.top.x, p.z - chair.top.z)) : '–'} m from it; a snack bar may then stand ${Math.round(q)} m from its middle`);
}
