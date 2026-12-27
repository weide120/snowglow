import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';

// How much of each starter run is too flat to glide on (under 3.5 %), and its longest flat stretch.
const a = Number(process.argv[2] ?? 1);
const b = Number(process.argv[3] ?? 30);
for (let seed = a; seed <= b; seed++) {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const out: string[] = [];
  for (const r of resort.runs) {
    let flat = 0;
    let longest = 0;
    let cur = 0;
    for (let i = 0; i < r.count - 1; i++) {
      if (r.along[i] < 0.035) {
        flat++;
        cur++;
        longest = Math.max(longest, cur);
      } else cur = 0;
    }
    const step = r.length / (r.count - 1);
    out.push(`${r.name} ${Math.round(r.length)} m, drop ${Math.round(r.line[1] - r.line[(r.count - 1) * 3 + 1])}, flat ${Math.round(flat * step)} m (longest ${Math.round(longest * step)})`);
  }
  const top = resort.lifts[0]?.stations[resort.lifts[0].stations.length - 1];
  console.log(`seed ${seed}: top ${top ? Math.round(world.heightAt(top.x, top.z) - world.village.y) : '?'} m above the village | ${out.join(' | ')}`);
}
