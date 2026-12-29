import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { fromLine, fromWalls } from '../../src/gen/lanes';
import { createFolk } from '../../src/render/villagers';

/**
 * The village's lanes and the people on them: a way to every front door, none of it through a wall;
 * lamps, fences and trees clear of walls and lanes; and a day of the villagers' comings and goings in
 * which nobody walks through a house, nobody stands against a wall, and everybody gets where they
 * were going. `pnpm dlx tsx tools/checks/lanes.ts [mountain ...]`
 */
let bad = 0;
const say = (ok: boolean, what: string): void => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};
const seeds = process.argv.slice(2).map(Number);
for (const seed of seeds.length ? seeds : [7, 3, 12]) {
  const world = generateWorld(seed);
  scatterWorld(world);
  const L = world.lanes;
  const Y = world.yards;
  if (!L || !Y) {
    say(false, `mountain ${seed}: no lanes`);
    continue;
  }
  const houses = world.houses.filter((h) => h.place !== 'lone');
  const wall = (x: number, z: number): number => Math.min(...houses.map((h) => fromWalls(h, x, z)));
  say(houses.every((h) => L.doors[h.id] >= 0), `mountain ${seed}: a lane to each of the ${houses.length} doors; ${L.square ? `a square ${Math.round(L.square.r * 2)} m across` : 'no square'}`);
  let near = Infinity;
  for (let i = 0; i < L.nodes.length; i += 2) near = Math.min(near, wall(L.nodes[i], L.nodes[i + 1]));
  say(near > 0.9, `mountain ${seed}: no lane nearer to a wall than ${near.toFixed(1)} m`);
  // one network: every place can be walked to from every other
  const seen = new Set([0]);
  const todo = [0];
  while (todo.length) for (const n of L.joined[todo.pop()!]) if (!seen.has(n)) (seen.add(n), todo.push(n));
  say(seen.size === L.joined.length, `mountain ${seed}: all the lanes hang together`);
  const lane = (x: number, z: number): number => Math.min(...L.lanes.map((l) => fromLine(l.pts, x, z) - l.half));
  say(Y.lamps.length > 8 && Y.lamps.every((l) => wall(l.x, l.z) > 1 && lane(l.x, l.z) > 0.2), `mountain ${seed}: ${Y.lamps.length} lamps beside the lanes`);
  say(Y.fences.every((f) => lane((f.ax + f.bx) / 2, (f.az + f.bz) / 2) > 1) && Y.trees.every((t) => wall(t.x, t.z) > 2 && lane(t.x, t.z) > 2), `mountain ${seed}: ${Y.fences.length} lengths of fence and ${Y.trees.length} garden trees, none across a lane`);

  // a day about the lanes, in steps of a quarter of a second
  const life = createFolk(world)!;
  let inWall = 0;
  let stuck = 0;
  let trips = 0;
  const still = life.folk.map(() => 0);
  const was = life.folk.map((v) => ({ x: v.x, z: v.z, in: true }));
  for (let t = 0; t < 3 * 3600 * 4; t++) {
    life.step(0.25, 9 + t / 14400, 0, () => false);
    if (t % 4) continue;
    life.folk.forEach((v, i) => {
      const w = was[i];
      if (v.indoors > 0) {
        if (!w.in) trips++;
        w.in = true;
        still[i] = 0;
        return;
      }
      w.in = false;
      if (t % 20 === 0 && wall(v.x, v.z) < 0.1) inWall++;
      still[i] = v.standing <= 0 && Math.hypot(v.x - w.x, v.z - w.z) < 0.2 ? still[i] + 1 : 0;
      if (still[i] > 4) stuck++;
      w.x = v.x;
      w.z = v.z;
    });
  }
  say(inWall === 0, `mountain ${seed}: three hours of ${life.folk.length} villagers, nobody in a wall`);
  say(stuck === 0, `mountain ${seed}: nobody stuck on the way`);
  say(trips > 100, `mountain ${seed}: ${trips} times someone got to a door`);
  // the resort builds over the square: they go round it or stay in, and nobody walks through
  if (L.square) {
    const sq = L.square;
    const taken = (x: number, z: number, r: number): boolean => Math.hypot(x - sq.x, z - sq.z) < sq.r + r;
    let through = 0;
    for (let t = 0; t < 3600 * 4; t++) {
      life.step(0.25, 14.5 + t / 14400, 0, taken);
      if (t > 1200 * 4) for (const v of life.folk) if (v.indoors <= 0 && taken(v.x, v.z, -0.5)) through++;
    }
    say(through === 0, `mountain ${seed}: with the square built over nobody walks through it`);
  }
}
console.log(bad ? `${bad} failed` : 'all held');
process.exit(bad ? 1 : 0);
