/**
 * The animals: they keep to open ground and to each other, chamois run from whoever comes near and
 * come back, cows do not mind; and nobody slides about without walking.
 * Run: pnpm dlx tsx tools/checks/animals.ts [mountain]
 */
import { buildChamois, buildCow, buildEagle } from '../../src/render/beasts';
import { CHAMOIS, COW, createHerds, makeHerd, openGround } from '../../src/render/herds';
import { mulberry32 } from '../../src/core/rng';
import { scatterWorld } from '../../src/gen/scatter';
import { generateWorld } from '../../src/gen/terrain';

const seed = Number(process.argv[2] ?? 7);
let bad = 0;
const ok = (good: boolean, what: string): void => {
  if (!good) bad++;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`);
};
const world = generateWorld(seed);
const scatter = scatterWorld(world);
const rnd = mulberry32(seed + 1);
for (const [name, g] of [['chamois', buildChamois()], ['cow', buildCow()], ['eagle', buildEagle()]] as const) {
  const p = g.getAttribute('position').array;
  const sound = [...Object.values(g.attributes)].every((a) => Array.from(a.array).every(Number.isFinite));
  ok(sound && p.length / 9 < 2200, `${name}: ${p.length / 9} triangles, every number sound`);
}
for (const [name, kind, steep] of [['chamois', CHAMOIS, 0.85], ['cows', COW, 0.42]] as const) {
  const ground = openGround(world, scatter, () => false, steep);
  const { free, clear } = ground;
  const sim = createHerds(world, kind, ground, seed);
  let inTree = 0;
  const list = [];
  for (let t = 0; t < 20000 && list.length < 6; t++) {
    const x = (rnd() - 0.5) * (world.size - 900);
    const z = (rnd() - 0.5) * (world.size - 900);
    if (free(x, z) && free(x + 20, z) && free(x - 20, z) && free(x, z + 20) && free(x, z - 20)) list.push(makeHerd(x, z, 7, kind === COW ? 24 : 13, kind, free, rnd));
  }
  sim.set(list);
  let close = 0;
  let off = 0;
  let slid = 0;
  let steps = 0;
  const modes = new Map<string, number>();
  const run = (secs: number, people: { x: number; z: number; speed: number }[]): void => {
    for (let t = 0; t < secs; t += 0.06) {
      const before = sim.herds.map((h) => h.beasts.map((b) => [b.x, b.z, b.gone]));
      sim.step(0.06, 11, people);
      sim.herds.forEach((h, i) => h.beasts.forEach((b, j) => {
        steps++;
        modes.set(b.mode, (modes.get(b.mode) ?? 0) + 1);
        if (clear(b.x, b.z).gap < -0.8) inTree++;
        if (!free(b.x, b.z)) off++;
        const [x, z, gone] = before[i][j];
        if (Math.hypot(b.x - x, b.z - z) > 0.03 && b.gone === gone) slid++;
        for (let k = 0; k < j; k++) if (Math.hypot(b.x - h.beasts[k].x, b.z - h.beasts[k].z) < 1.4) close++;
      }));
    }
  };
  run(600, []);
  const strays = Math.max(...sim.herds.flatMap((h) => h.beasts.map((b) => Math.hypot(b.x - h.x, b.z - h.z))));
  ok(close / steps < 0.002, `${name}: stand in each other ${((close / steps) * 100).toFixed(2)} % of the time`);
  ok(off / steps < 0.01, `${name}: off open ground ${((off / steps) * 100).toFixed(2)} %`);
  ok(slid === 0, `${name}: moved without a step ${slid} times`);
  ok(strays < 60, `${name}: the furthest from its herd ${strays.toFixed(0)} m`);
  ok(['graze', 'walk', 'look', 'lie'].every((m) => (modes.get(m) ?? 0) / steps > 0.02), `${name}: ${[...modes].map(([m, n]) => `${m} ${((n / steps) * 100).toFixed(0)} %`).join(', ')}`);
  const h = sim.herds[0];
  const who = { x: h.x + 25, z: h.z, speed: 8 };
  const at = [h.x, h.z];
  run(16, [who]);
  const d = Math.min(...h.beasts.map((b) => Math.hypot(b.x - who.x, b.z - who.z)));
  ok(inTree / steps < 0.001, `${name}: in a tree or a rock ${((inTree / steps) * 100).toFixed(2)} % of the time`);
  if (kind.shy) {
    ok(d > 40, `${name}: ${d.toFixed(0)} m from a skier who came to 25 m of them`);
    run(700, []);
    ok(Math.hypot(h.x - at[0], h.z - at[1]) < 20, `${name}: home again after it was quiet`);
  } else ok(Math.hypot(h.x - at[0], h.z - at[1]) < 1, `${name}: do not mind`);
}
process.exit(bad ? 1 : 0);
