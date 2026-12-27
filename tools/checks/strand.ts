import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// Nobody is to be caught on the mountain by the snow going or by the season turning.
// 1. A thaw in the middle of a ski day: at half past eleven the snowpack is cut to a few
//    centimetres by hand, and the network is redrawn the way it is when the player builds
//    something. No run may be roped off before the next morning, and nobody rescued.
// 2. The calendar turning from April to May at every speed: nothing is taken from under
//    anyone. The runs that had snow on the last day of April are still skied the next noon.
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const forest = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

{
  const resort = new Resort(world, forest);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  const news: string[] = [];
  s.news = (t) => news.push(t);
  const w = s.weather as unknown as { depth: Float32Array };
  s.clock.speed = 1;
  while (!(s.clock.day === 3 && s.clock.hour >= 11.5)) s.step(2);
  const there = s.people.guests.length;
  const before = s.people.today.rescued;
  news.length = 0;
  for (let i = 0; i < w.depth.length; i++) w.depth[i] = Math.min(w.depth[i], 3);
  // what building anything does: the network is drawn again, and the snow looked at again
  (s.people as unknown as { snowKnown: boolean }).snowKnown = false;
  s.step(2);
  let shutNow = resort.runs.filter((r) => r.shutLength > 0).length;
  // and what an avalanche or a light switch does
  (s as unknown as { checkSnow(tell: boolean): void }).checkSnow(false);
  shutNow = Math.max(shutNow, resort.runs.filter((r) => r.shutLength > 0).length);
  while (s.clock.day === 3 && s.clock.hour < 18) s.step(2);
  const rescued = s.people.today.rescued - before;
  say(shutNow === 0, `thaw at 11:30 with ${there} people on the mountain: ${shutNow} runs roped off during the day`);
  say(rescued === 0, `${rescued} people had to be fetched by the patrol that day`);
  const live = resort.thinnest(resort.runs[0], (x, z) => resort.snow.depthAt(s.weather, x, z));
  console.log(`     ${resort.runs[0].name} has ${Math.round(live.cm)} cm at its thinnest that evening`);
  news.length = 0;
  while (!(s.clock.day === 4 && s.clock.hour >= 7.2)) s.step(2);
  const shutMorning = resort.runs.filter((r) => r.shutLength > 0 || r.use !== 'ski').length;
  say(shutMorning > 0, `next morning at seven: ${shutMorning} of ${resort.runs.length} runs roped off, or no longer ski runs, before anyone is up`);
  for (const t of news) if (/snow/i.test(t) && !t.startsWith('Today')) console.log(`     > ${t.slice(0, 200)}`);
  // snow that comes back during the day takes the ropes down at once
  while (!(s.clock.day === 4 && s.clock.hour >= 11)) s.step(2);
  for (let i = 0; i < w.depth.length; i++) w.depth[i] += 40;
  // (the look at the snow that the running resort takes every hour)
  while (!(s.clock.day === 4 && s.clock.hour >= 12.1)) s.step(2);
  const shutAfter = resort.runs.filter((r) => r.shutLength > 0 || r.use !== 'ski').length;
  say(shutAfter === 0, `40 cm falls at eleven: ${shutAfter} runs still shut an hour later`);
}

for (const speed of [1, 3, 5]) {
  const resort = new Resort(world, forest);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.news = () => {};
  s.clock.speed = 5;
  while (s.clock.day < 20) s.step(1 / 30);
  s.clock.speed = speed;
  const frame = speed === 1 ? 2 : 1 / 30;
  let peak = 0;
  let rescued = 0;
  const skied = resort.runs.filter((r) => r.use === 'ski').length;
  while (s.clock.day < 21 || s.clock.hour < 12) {
    const r0 = s.people.today.rescued;
    const day0 = s.clock.day;
    s.step(frame);
    if (s.clock.day === day0) rescued += s.people.today.rescued - r0;
    peak = Math.max(peak, s.people.guests.length);
  }
  const still = resort.runs.filter((r) => r.use === 'ski').length;
  say(rescued === 0 && still > 0 && s.people.guests.length > 0, `April turns to May at speed ${speed}: up to ${peak} on the mountain, ${rescued} rescued; ${still} of the ${skied} runs skied in April are skied at noon on the first day of May, with ${s.people.guests.length} people out`);
}
console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
