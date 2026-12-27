import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort, SNOW_GOOD, SNOW_MIN, thinOf } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// A thaw, made by hand: from the third morning the snowpack loses a fifth of itself every day
// until nothing is left to ski on, then half a metre falls. Shows what the game says (the warning
// before a run is roped off, the notice when skiing stops and when it is back), how many
// visitors come, and what the picture of the runs is given to draw (how thin, how worn).
// With `guns`, the shortest run has cannons from the start: it should stay open through the thaw.
const seed = Number(process.argv[2] ?? 7);
const guns = process.argv.includes('guns');
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const s = new Session(resort, seed);
s.fitFleet();
const news: string[] = [];
s.news = (t) => {
  if (!t.startsWith('Yesterday') && !t.startsWith('Today')) news.push(t);
};
if (guns) {
  const r = resort.runs.slice().sort((a, b) => a.length - b.length)[0];
  resort.setRunCannons(r.id, { fitted: true });
  console.log(`cannons fitted along ${r.name}`);
}
const w = s.weather as unknown as { depth: Float32Array; fresh: Float32Array };
s.clock.speed = 1;
let made = 0;
let makingHours = 0;
const layer = (arr: Uint8Array, r: (typeof resort.runs)[number], share: number): number => {
  const i = Math.min(r.count - 1, Math.floor(r.count * share));
  const n = world.grid;
  const half = world.size / 2;
  const k = Math.round((r.line[i * 3 + 2] + half) / world.cell) * n + Math.round((r.line[i * 3] + half) / world.cell);
  return arr[k];
};
console.log(`a run is roped off under ${SNOW_MIN} cm and skis well from ${SNOW_GOOD} cm; the picture's thin figure: ${[30, 26, 20, 14, 8, 4, 0].map((c) => `${c} cm → ${thinOf(c).toFixed(2)}`).join(', ')}`);
/** a step of the game, counting the hours any run's cannons are at work */
const tick = (): void => {
  const before = s.clock.hour;
  s.step(2);
  let dh = s.clock.hour - before;
  if (dh < 0) dh += 24;
  for (const r of resort.runs) if (r.making) makingHours += dh;
};
for (let d = 1; d <= 16; d++) {
  while (s.clock.day <= d && !(s.clock.day === d && s.clock.hour >= 6.9)) tick();
  // the hand of the thaw, just before the morning's look at the snow
  if (d >= 3 && d <= 11) for (let i = 0; i < w.depth.length; i++) w.depth[i] *= 0.8;
  if (d === 13) for (let i = 0; i < w.depth.length; i++) w.depth[i] += 50;
  news.length = 0;
  while (s.clock.hour < 12 || s.clock.day < d) tick();
  made = Math.max(...resort.runs.map((r) => r.made));
  const runs = resort.runs.map((r) => `${r.name} ${Math.round(r.snow)} cm${r.shutLength > 0 ? ` (${Math.round(r.shutLength)} m shut)` : ''} thin top/foot ${layer(world.pisteThin, r, 0.1)}/${layer(world.pisteThin, r, 0.95)}`);
  console.log(`\nday ${d} noon: ${s.skiingStopped ? 'SKIING STOPPED' : 'skiing'}, ${s.people.guests.length} on the mountain, expected ${Math.round(s.people.expected)} a day${guns ? `, machine snow ${Math.round(made)} cm` : ''}\n  ${runs.join('\n  ')}`);
  for (const t of news) console.log(`  > ${t}`);
  // let the afternoon and the night pass
  while (s.clock.day === d) tick();
}
const worn = resort.runs.map((r) => `${r.name} surface ${(r.surface * 100).toFixed(0)} %, wear layer ${layer(world.pisteWear, r, 0.5)}`);
console.log(`\nat the end: ${worn.join('; ')}${guns ? `; the cannons ran ${makingHours.toFixed(0)} run-hours` : ''}`);
