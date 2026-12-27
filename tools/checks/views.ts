import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { SceneryField, viewWord } from '../../src/sim/scenery';

// The views each mountain has: how long they take to work out, how the figure is spread over the
// map, what it is at the village, the first top station and the summit, and a picture of it.
const seeds = (process.argv[2] ?? '7').split(',').map(Number);
for (const seed of seeds) {
  const world = generateWorld(seed);
  const forest = scatterWorld(world).forestDensity;
  const t0 = performance.now();
  const s = new SceneryField(world, forest);
  const ms = performance.now() - t0;
  const bins = [0, 0, 0, 0, 0];
  let westOpen = 0;
  for (let k = 0; k < s.open.length; k++) {
    const v = s.open[k];
    bins[v >= 0.85 ? 4 : v >= 0.68 ? 3 : v >= 0.45 ? 2 : v >= 0.25 ? 1 : 0]++;
    if (s.west[k] >= 0.55 && v >= 0.45) westOpen++;
  }
  const pct = (n: number) => `${Math.round((n / s.open.length) * 100)} %`;
  const at = (name: string, p: { x: number; z: number }) => `${name} ${s.viewAt(p.x, p.z).toFixed(2)} (${viewWord(s.viewAt(p.x, p.z))}, sunset ${s.sunsetAt(p.x, p.z).toFixed(2)})`;
  console.log(`\nseed ${seed}: worked out in ${Math.round(ms)} ms. Of the map: none ${pct(bins[0])}, pleasant ${pct(bins[1])}, fine ${pct(bins[2])}, grand ${pct(bins[3])}, breathtaking ${pct(bins[4])}; fine and open to the sunset ${pct(westOpen)}`);
  console.log(`  ${at('village', world.village)}; ${at('first top station', world.topStation)}; ${at('summit', world.summit)}; best ${s.best.v.toFixed(2)} at ${Math.round(world.heightAt(s.best.x, s.best.z))} m`);
  if (seeds.length === 1) {
    // a picture: north at the top, one character every 96 m
    const chars = ' .:-=+*#%@';
    for (let j = 0; j < s.n; j += 4) {
      let row = '  ';
      for (let i = 0; i < s.n; i += 2) {
        const x = i * s.cell - world.size / 2;
        const z = j * s.cell - world.size / 2;
        const near = (p: { x: number; z: number }) => Math.hypot(p.x - x, p.z - z) < 50;
        row += near(world.village) ? 'V' : near(world.summit) ? 'S' : near(world.topStation) ? 'T' : chars[Math.min(9, Math.floor(s.viewAt(x, z) * 10))];
      }
      console.log(row);
    }
  }
}
