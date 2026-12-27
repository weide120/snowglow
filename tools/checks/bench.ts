import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';

// "Cut in": a bench for a run where the hillside tilts across it. What it does to a traverse, what it costs,
// that a run lying down the fall line is left alone, and that undo puts the hillside back.
const seed = Number(process.argv[2] ?? 7);
const WIDTH = Number(process.argv[3] ?? 36);
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const k = (v: number) => `${Math.round(v / 1000)}k`;
const top = resort.lifts[0].top;
const grad = (x: number, z: number) => {
  const gx = (world.heightAt(x + 12, z) - world.heightAt(x - 12, z)) / 24;
  const gz = (world.heightAt(x, z + 12) - world.heightAt(x, z - 12)) / 24;
  return { gx, gz, g: Math.hypot(gx, gz) };
};
/** A line that crosses the slope, losing a little height: a traverse. `down` is how much it turns downhill. */
const traverse = (x: number, z: number, len: number, down: number, sign: number): number[] => {
  const pts = [x, z];
  for (let s = 0; s < len; s += 60) {
    const g = grad(x, z);
    const dx = (-g.gz / (g.g || 1)) * sign - (g.gx / (g.g || 1)) * down;
    const dz = (g.gx / (g.g || 1)) * sign - (g.gz / (g.g || 1)) * down;
    const l = Math.hypot(dx, dz) || 1;
    x += (dx / l) * 60;
    z += (dz / l) * 60;
    pts.push(x, z);
  }
  return pts;
};
const describe = (p: { difficulty: string; length: number; avgGrade: number; maxGrade: number; tiltLength: number; side: Float32Array | number[]; count: number }) => {
  let worst = 0;
  for (let i = 0; i < p.count; i++) worst = Math.max(worst, p.side[i]);
  return `${p.difficulty}, ${Math.round(p.length)} m, avg ${Math.round(p.avgGrade * 100)}%, steepest ${Math.round(p.maxGrade * 100)}%, tilting ${p.tiltLength} m, worst tilt ${Math.round(worst * 100)}%`;
};
let shown = 0;
for (const sign of [1, -1]) {
  for (const down of [0.25, 0.5, 2.5]) {
    for (const off of [60, 160]) {
      const pts = traverse(top.x + sign * off, top.z + 40, 540, down, sign);
      const plan = resort.planRun(pts, WIDTH);
      if (plan.issues.length) continue;
      const est = resort.benchEstimate(plan);
      const sum0 = world.heights.reduce((a, b) => a + b, 0);
      const asis = describe(plan);
      const run = resort.addRun(plan, { smooth: true, bench: true });
      console.log(`${down >= 2 ? 'down the hill' : 'traverse'} (turn ${down}, side ${sign}, ${off} m off):`);
      console.log(`   as it lies: ${asis}`);
      console.log(`   cut in:     ${describe(run)}; estimate ${Math.round(est.length)} m, ${Math.round(est.volume)} m³, ${k(est.cost)}; charged ${k(run.cost - plan.cost)} for earth`);
      resort.undo();
      const sum1 = world.heights.reduce((a, b) => a + b, 0);
      console.log(`   undo: heights ${Math.abs(sum1 - sum0) < 1e-6 ? 'back exactly' : `differ by ${(sum1 - sum0).toFixed(3)}`}, runs ${resort.runs.length}`);
      shown++;
      break;
    }
  }
}
// a standing run cut in afterwards
{
  const pts = traverse(top.x + 80, top.z + 40, 540, 0.3, 1);
  const plan = resort.planRun(pts, WIDTH);
  if (!plan.issues.length) {
    const run = resort.addRun(plan);
    const before = describe(run);
    const est = resort.benchEstimate(run);
    const cost = resort.benchRun(run.id);
    console.log(`a standing run: ${before}\n   after cutting in: ${describe(run)}; estimate ${k(est.cost)}, charged ${k(cost)}; ground "${run.bench ? 'cut in' : run.smooth ? 'smoothed' : 'as it lies'}"`);
    console.log(`   undo: ${resort.undo()} -> ${describe(run)}; ground "${run.bench ? 'cut in' : run.smooth ? 'smoothed' : 'as it lies'}"`);
  }
}
console.log(`${shown} lines tried`);
