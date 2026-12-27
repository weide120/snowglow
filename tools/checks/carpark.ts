import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, BuildingPlan, PARKING_STEEPEST, Resort } from '../../src/sim/resort';
import { DRIVE_LONGEST, RAMP_MOST, driveCharge } from '../../src/sim/drive';

// A car park wherever a road can be laid, and not only beside the valley road: the road to it is
// charged by its length and by how hard the ground is.
//   - beside the valley road a car park costs what it always did
//   - on a level meadow some hundreds of metres off it can be built, for a little more
//   - up the mountain it can be built too, for a great deal more, by a road that climbs no steeper
//     than a road can, starts on the valley road and ends in the lot
//   - the road keeps off houses, stations and the lake; where it meets a piste it goes under it
//   - a place no road can reach says so; a lot on ground too steep to terrace says so
//   - built: the trees on its way are felled, the ground under it is paved, nothing else may be
//     built on it, it is saved and loaded as laid, moving the lot pays for the new road, and one
//     undo takes lot and road away again
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const forest = scatterWorld(world).forestDensity;
const resort = new Resort(world, forest);
resort.buildStarter();
const T = BUILDING_TYPES.parking;

let failed = 0;
const say = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const note = (text: string) => console.log(`     ${text}`);
const k = (v: number) => `€ ${Math.round(v / 1000)} k`;

if (world.road.length < 8) {
  console.log(`mountain ${seed} has no valley road: nothing to check here`);
  process.exit(0);
}
const v = world.village;
const roadD = (x: number, z: number) => {
  let best = Infinity;
  for (let q = 0; q < world.road.length; q += 2) best = Math.min(best, Math.hypot(world.road[q] - x, world.road[q + 1] - z));
  return best;
};
/** The first place a car park can stand whose distance from the valley road and height above the village fit. */
const find = (where: (road: number, up: number, x: number, z: number) => boolean, ok: (p: BuildingPlan) => boolean = () => true): BuildingPlan | null => {
  for (let ring = 60; ring <= 2600; ring += 60) {
    const n = Math.max(6, Math.round((2 * Math.PI * ring) / 120));
    for (let q = 0; q < n; q++) {
      const a = (q / n) * Math.PI * 2;
      const x = v.x + Math.cos(a) * ring;
      const z = v.z + Math.sin(a) * ring;
      const d = roadD(x, z);
      const up = world.heightAt(x, z) - v.y;
      if (!where(d, up, x, z)) continue;
      const p = resort.planBuilding('parking', x, z);
      if (!p.issues.length && ok(p)) return p;
    }
  }
  return null;
};
/**
 * The steepest the road to this lot climbs over any 30 m of its length, on the ground as it will be: level on the lot,
 * and blended back into the hill over the 11 m round it. `ramp`: the same over any 12 m of its last stretch, where it
 * comes onto the lot over that blend.
 */
const steepest = (p: BuildingPlan, ramp = false): number => {
  const line = p.drive!.line;
  const level = world.heightAt(p.x, p.z);
  const heightAt = (x: number, z: number): number => {
    const h = world.heightAt(x, z);
    const t = Math.max(0, Math.min(1, (Math.hypot(x - p.x, z - p.z) - (T.radius + 1)) / 11));
    return level + (h - level) * t * t * (3 - 2 * t);
  };
  let most = 0;
  const span = ramp ? 4 : 10;
  for (let q = 0; q + span + 1 < line.length; q += 2) {
    // (along the road, not as the crow flies: round a hairpin the two ends of 30 m of road stand almost above one another)
    let d = 0;
    for (let i = q; i < q + span; i += 2) d += Math.hypot(line[i + 2] - line[i], line[i + 3] - line[i + 1]);
    if (d < span * 2) continue;
    // the ramp is the part within reach of the levelled ground; the road proper is all that ends before it
    const near = Math.hypot(line[q + span] - p.x, line[q + span + 1] - p.z) < T.radius + 12 + 6 || Math.hypot(line[q] - p.x, line[q + 1] - p.z) < T.radius + 12 + 6;
    if (near !== ramp) continue;
    most = Math.max(most, Math.abs(heightAt(line[q + span], line[q + span + 1]) - heightAt(line[q], line[q + 1])) / d);
  }
  return most;
};

console.log(`— mountain ${seed}: what a car park costs, by where it stands —`);
const near = find((d, up) => d > 40 && d < 110 && Math.abs(up) < 15);
const meadow = find(
  (d, up) => d > 300 && d < 450 && Math.abs(up) < 25,
  (p) => !!p.drive && p.drive.cut < 40 && p.drive.hairpins === 0 && p.drive.pistes === 0 && p.cost - T.cost === driveCharge(p.drive),
);
const hill = find((d, up) => d > 500 && up > 60 && up < 160);
const high = find((d, up) => up > 180);
say(!!near && near.cost === T.cost, near ? `beside the valley road (${Math.round(roadD(near.x, near.z))} m off): ${k(near.cost)}, as it always was; the road in is ${Math.round(near.drive!.length)} m and within the price` : 'no place found beside the valley road');
if (meadow) {
  note(meadow.notes[0]);
  say(meadow.cost > T.cost && meadow.cost < T.cost + 45_000, `on a level meadow ${Math.round(roadD(meadow.x, meadow.z))} m from the valley road (where it used to be refused): ${k(meadow.cost)}, ${k(meadow.cost - T.cost)} more for ${Math.round(meadow.drive!.length)} m of road`);
} else note('(no level meadow 300 to 450 m from the road on this mountain)');
if (hill) {
  note(hill.notes.find((t) => t.startsWith('The road in')) ?? '');
  const per = driveCharge(hill.drive!) / Math.max(1, hill.drive!.length - 150);
  say(hill.cost > T.cost * 2 && per > 90, `on the mountainside ${Math.round(world.heightAt(hill.x, hill.z) - v.y)} m above the village: ${k(hill.cost)}, the road ${Math.round(per)} € a metre past its first 150 m (60 on level ground)`);
  say(steepest(hill) <= 0.185, `its road climbs no steeper than ${Math.round(steepest(hill) * 100)} % over any 30 m (laid out at 15 % at most on a 16 m grid: between its points the ground runs a little steeper)`);
  say(steepest(hill, true) <= RAMP_MOST + 0.04, `and comes onto the lot by a ramp of ${Math.round(steepest(hill, true) * 100)} % at its steepest (${Math.round(RAMP_MOST * 100)} % allowed there)`);
} else note('(no place for a lot 60 to 160 m above the village on this mountain)');
if (high) {
  note(high.notes.find((t) => t.startsWith('The road in')) ?? '');
  say(high.cost > (hill?.cost ?? T.cost * 2), `higher still, ${Math.round(world.heightAt(high.x, high.z) - v.y)} m above the village: ${k(high.cost)} for ${Math.round(high.drive!.length)} m of road with ${high.drive!.hairpins} hairpins`);
  say(high.drive!.length <= DRIVE_LONGEST + 150 && steepest(high) <= 0.185 && steepest(high, true) <= RAMP_MOST + 0.04, `and that road too is one a car can drive (${Math.round(steepest(high) * 100)} % at its steepest, ${Math.round(steepest(high, true) * 100)} % on the ramp)`);
} else note('(nowhere 180 m above the village can be reached by a road on this mountain)');

console.log('— where the road runs —');
for (const p of [meadow, hill, high]) {
  if (!p?.drive) continue;
  const line = p.drive.line;
  const start = roadD(line[0], line[1]);
  const end = Math.hypot(line[line.length - 2] - p.x, line[line.length - 1] - p.z);
  let wet = 0;
  let built = 0;
  for (let q = 0; q < line.length; q += 2) {
    const x = line[q];
    const z = line[q + 1];
    if (world.heightAt(x, z) < world.lake.level && Math.hypot((x - world.lake.x) / world.lake.rx, (z - world.lake.z) / world.lake.rz) < 1) wet++;
    for (const l of resort.lifts) for (const s of l.stations) if (Math.hypot(s.x - x, s.z - z) < 8) built++;
    for (const o of world.houses) if (Math.hypot(o.x - x, o.z - z) < o.r) built++;
  }
  say(start < 12 && end < T.radius && !wet && !built, `${Math.round(p.drive.length)} m: it leaves the valley road (${start.toFixed(0)} m from its middle), ends in the lot (${end.toFixed(0)} m from its middle), and crosses no water, station or house`);
}

console.log('— where it cannot be —');
{
  let tooSteep = '';
  let noRoad = '';
  for (let ring = 400; ring <= 2700 && !(tooSteep && noRoad); ring += 100) {
    for (let q = 0; q < 24; q++) {
      const a = (q / 24) * Math.PI * 2;
      const p = resort.planBuilding('parking', v.x + Math.cos(a) * ring, v.z + Math.sin(a) * ring);
      if (!tooSteep && p.issues.some((t) => t.startsWith('Too steep even for a terraced'))) tooSteep = p.issues.find((t) => t.startsWith('Too steep'))!;
      if (!noRoad && p.issues.some((t) => t.startsWith('No road can be laid'))) noRoad = p.issues.find((t) => t.startsWith('No road'))!;
    }
  }
  say(!!tooSteep, tooSteep ? `on ground over ${Math.round(PARKING_STEEPEST * 100)} %: "${tooSteep}"` : 'no ground too steep for a lot was found');
  if (noRoad) say(true, `where no road gets to: "${noRoad.slice(0, 60)}…"`);
  else note('(every place tried on this mountain could be reached)');
}

const pick = hill ?? meadow;
if (pick?.drive) {
  console.log('— built —');
  const depth = resort.undoDepth;
  const treesBefore = world.cleared.reduce((n, c) => n + c, 0);
  const b = resort.addBuilding(pick);
  const line = b.drive!.line;
  const cellOf = (x: number, z: number) => Math.round((z + world.size / 2) / world.cell) * world.grid + Math.round((x + world.size / 2) / world.cell);
  let standing = 0;
  let bare = 0;
  for (let q = 0; q < line.length; q += 2) {
    const c = cellOf(line[q], line[q + 1]);
    if (!world.cleared[c]) standing++;
    if (world.paved[c] > 0.3) bare++;
  }
  say(standing === 0, `no tree left standing on its ${line.length / 2} points (${world.cleared.reduce((n, c) => n + c, 0) - treesBefore} more cells cleared for lot and road)`);
  say(bare >= (line.length / 2) * 0.9, `the ground under it is paved at ${bare} of them`);
  const mid = (line.length >> 2) << 1;
  const on = resort.planBuilding('hut', line[mid], line[mid + 1]);
  say(on.issues.some((t) => t.startsWith('On a road')), `a hut on the road is refused: "${on.issues.find((t) => t.startsWith('On a road')) ?? on.issues[0] ?? 'allowed'}"`);
  say(resort.waysIn().some((w) => w.building === b), `it is a way in (${resort.waysIn().length} in all)`);
  // saved and loaded
  const saved = JSON.parse(JSON.stringify(resort.serialize()));
  const again = new Resort(generateWorld(seed), scatterWorld(world).forestDensity);
  again.restore(saved);
  const b2 = again.buildings.find((x) => x.id === b.id);
  const same = !!b2?.drive && b2.drive.line.length === line.length && b2.drive.line.every((p, i) => Math.abs(p - line[i]) <= 0.51);
  say(same && b2!.cost === b.cost, `saved and loaded: the same road (${Math.round(b2?.drive?.length ?? 0)} m) and the same price (${k(b2?.cost ?? 0)})`);
  // an old save had no road with it: the car park gets the one it would have had
  const old = JSON.parse(JSON.stringify(saved));
  for (const x of old.buildings) delete x.drive;
  const older = new Resort(generateWorld(seed), scatterWorld(world).forestDensity);
  older.restore(old);
  say(!!older.buildings.find((x) => x.id === b.id)?.drive, 'a save from before roads were laid loads with a road to it');
  // moved: the new road is paid for
  const to = find((d, up, x, z) => d > 200 && Math.abs(up) < 40 && Math.hypot(x - b.x, z - b.z) > 300, (p) => !!p.drive && p.drive.length > 200);
  if (to) {
    const plan = resort.planBuilding('parking', to.x, to.z, undefined, b.id);
    const cost = resort.moveCost('parking') + driveCharge(plan.drive!);
    const moved = resort.moveBuilding(b.id, plan);
    say(!!moved?.drive && Math.abs(moved.drive.length - plan.drive!.length) < 1 && cost >= resort.moveCost('parking'), `moved ${Math.round(Math.hypot(plan.x - b.x, plan.z - b.z))} m: the road is laid anew (${Math.round(plan.drive!.length)} m) and the move costs ${k(cost)} (${k(resort.moveCost('parking'))} for the lot, the rest for the road)`);
    resort.undo();
    const back = resort.buildings.find((x) => x.id === b.id);
    say(!!back && Math.hypot(back.x - b.x, back.z - b.z) < 0.01 && back.drive?.line.length === line.length, 'undo: it is back where it stood, with its road');
  }
  resort.undo();
  say(resort.undoDepth === depth && !resort.buildings.some((x) => x.id === b.id) && world.cleared.reduce((n, c) => n + c, 0) === treesBefore, 'undo again: lot and road are gone and the trees stand');
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
