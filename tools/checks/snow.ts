import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// How the snow lies, and snow cannons on part of a run: a thin winter with the bottom bare,
// cannons on the whole run against cannons on the bare stretch only.
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const s = new Session(resort, seed);
s.fitFleet();
const w = s.weather;
const f = resort.snow;

// 1. the field: what a place makes of the snowpack at its height
{
  const by: Record<string, { n: number; d: number }> = {};
  const add = (key: string, d: number) => {
    const b = (by[key] ??= { n: 0, d: 0 });
    b.n++;
    b.d += d;
  };
  for (let k = 0; k < f.n * f.n; k += 7) {
    const x = (k % f.n) * f.cell - world.size / 2;
    const z = Math.floor(k / f.n) * f.cell - world.size / 2;
    const h = world.heightAt(x, z);
    const band = `${Math.floor((h - world.village.y) / 300) * 300}+`;
    const ratio = f.depthAt(w, x, z) / Math.max(1, w.depthAt(h));
    add(`height ${band.padStart(5)} all`, ratio);
    if (f.north[k] > 0.15) add(`height ${band.padStart(5)} shaded`, ratio);
    if (f.north[k] < -0.15) add(`height ${band.padStart(5)} sunny`, ratio);
    if (f.drift[k] > 0.3) add(`height ${band.padStart(5)} lee`, ratio);
    if (f.drift[k] < -0.3) add(`height ${band.padStart(5)} wind-blown`, ratio);
  }
  console.log(`seed ${seed} (${world.shape}), wind from the ${resort.wind.from}. Snow by height: village ${Math.round(w.depthAt(world.village.y))} cm, +500 m ${Math.round(w.depthAt(world.village.y + 500))} cm, +1000 m ${Math.round(w.depthAt(world.village.y + 1000))} cm`);
  console.log('share of the snow at its height that lies on a place (1 = as much as open flat ground):');
  for (const key of Object.keys(by).sort()) console.log(`   ${key.padEnd(28)} ${(by[key].d / by[key].n).toFixed(2)}  (${by[key].n} places)`);
}

// 2. a thin winter: bare up to 100 m above the village, good snow from about 200 m above it
const thin = () => {
  for (let i = 0; i < w.depth.length; i++) {
    const alt = 800 + i * 100;
    w.depth[i] = Math.max(0, (alt - world.village.y - 100) * 0.26);
    w.fresh[i] = 0;
  }
};
w.frozen = true;
w.temp = -7;
w.precip = 0;
thin();
const field = (x: number, z: number) => f.depthAt(w, x, z);
s.people.applySnow(field);
const run = resort.runs.find((r) => r.name === 'Panorama') ?? resort.runs[0];
console.log(`\nthin winter: ${run.name} ${Math.round(run.length)} m, snow at its thinnest ${Math.round(run.snow)} cm, shut ${Math.round(run.shutLength)} m`);
// where along the run does the natural snow run out?
let bareFrom = run.length;
for (let i = 0; i < run.count; i++) {
  if (field(run.line[i * 3], run.line[i * 3 + 2]) < 26) {
    bareFrom = i * 6;
    break;
  }
}
console.log(`   natural snow is under 26 cm from ${Math.round(bareFrom)} m down the run`);

const night = (label: string, from: number, to: number) => {
  resort.setRunCannons(run.id, { fitted: true, on: true, from, to });
  run.made = 0;
  const spentSoFar = () => s.economy.days.reduce((a, d) => a + (d.cost.snow ?? 0), 0) + (s.economy.today.cost.snow ?? 0);
  const paid0 = spentSoFar();
  let nights = 0;
  // nights from seven in the evening to seven in the morning, until the run opens or three have passed
  s.clock.speed = 1;
  do {
    while (s.clock.hour < 19) s.step(2);
    const day = s.clock.day;
    while (s.clock.day === day || s.clock.hour < 7.2) {
      s.step(2);
      w.temp = -7;
      thin();
    }
    s.people.applySnow(field);
    nights++;
  } while (run.shutLength > 0 && nights < 3);
  console.log(`   ${label}: fitting € ${Math.round(resort.cannonCost(run, to - from) / 1000)}k; after ${nights} night${nights > 1 ? 's' : ''} ${Math.round(run.made)} cm made on ${(resort.gunArea(run) / 10000).toFixed(1)} ha for € ${Math.round(spentSoFar() - paid0)}; thinnest ${Math.round(run.snow)} cm, shut ${Math.round(run.shutLength)} m`);
};
night('whole run', 0, run.length);
resort.setRunCannons(run.id, { fitted: false, on: false });
night(`thin part only (${Math.round(bareFrom)} m down to the bottom)`, bareFrom, run.length);
resort.setRunCannons(run.id, { fitted: false, on: false });
night('upper part only (the bare bottom left out)', 0, bareFrom);

// 3. a save keeps the stretch
resort.setRunCannons(run.id, { fitted: true, on: true, from: 400, to: 900 });
const saved = JSON.parse(JSON.stringify(resort.serialize()));
const sr = saved.runs.find((r: { name: string }) => r.name === run.name);
const world2 = generateWorld(seed);
const again = new Resort(world2, scatterWorld(world2).forestDensity);
again.restore(saved);
const r2 = again.runs.find((r) => r.name === run.name)!;
console.log(`\nsaved stretch ${sr.gunFrom}–${sr.gunTo} m; loaded ${r2.gunFrom}–${r2.gunTo} m, cannons ${r2.cannons}`);
