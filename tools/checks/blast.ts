import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { BLAST_AGAIN, BLAST_EVERY, BLAST_HOUR, blastRound } from '../../src/sim/avalanche';
import { YEAR_DAYS, WINTER_DAYS } from '../../src/sim/clock';

// The blasting team's rounds: when they fall, and that they keep a snowfall's load from coming down by
// itself. (Shooting at dawn alone did not: a slope loads within hours, and came down large the same night.)
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

// the rounds fall every four hours from the morning's, across midnight, at fine and coarse steps of the clock
for (const step of [0.01, 0.07, 0.5, 1.3]) {
  const got: { round: number; hour: number }[] = [];
  let h = 0;
  for (let t = 0; t < 48; t += step) {
    const before = h;
    h = (t + step) % 24;
    const r = blastRound(before, h);
    if (r >= 0) got.push({ round: r, hour: h });
  }
  const late = Math.max(...got.map((g) => (((g.hour - BLAST_HOUR - g.round * BLAST_EVERY) % 24) + 24) % 24));
  say(got.length === 2 * (24 / BLAST_EVERY) && late <= step + 1e-9, `a clock stepping ${step} h: ${got.length} rounds in two days, each within a step of its hour (the latest ${late.toFixed(2)} h after)`);
}

// the weather alone over three winters: every path left alone, shot at dawn only, and shot on every round
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const av = resort.avalanches;
av.refresh(resort);
const winters = 3;
const run = (dawn: number, later: boolean): { all: number; large: number; shots: number } => {
  const s = new Session(resort, seed);
  const w = s.weather;
  const c = s.clock;
  c.speed = 1;
  av.reset();
  let all = 0;
  let large = 0;
  let shots = 0;
  let acc = 0;
  while (c.day <= winters * YEAR_DAYS) {
    const before = c.hour;
    c.step(60);
    let passed = c.hour - before;
    if (passed < 0) passed += 24;
    w.sample();
    w.step(passed);
    if (!c.winter) {
      if (c.dayOfYear === WINTER_DAYS) av.reset();
      continue;
    }
    acc += passed;
    if (acc >= 0.5) {
      for (const r of av.step(w, acc, c.day, c.hour)) {
        all++;
        if (r.size >= 3) large++;
      }
      acc = 0;
    }
    const round = blastRound(before, c.hour);
    if (!dawn || round < 0 || (round > 0 && !later)) continue;
    const from = round === 0 ? dawn : Math.max(dawn, BLAST_AGAIN);
    for (const p of av.paths) {
      if (av.level(w, p) < from) continue;
      shots++;
      av.released(p, av.size(w, p, true) > 0);
    }
  }
  return { all: all / winters, large: large / winters, shots: shots / winters };
};
const alone = run(0, false);
const dawnOnly = run(3, false);
const rounds = run(3, true);
console.log(`     mountain ${seed}, ${av.paths.length} paths, a winter: left alone ${alone.all.toFixed(0)} slides (${alone.large.toFixed(0)} large or very large); shot at dawn only ${dawnOnly.all.toFixed(0)} (${dawnOnly.large.toFixed(0)}), ${dawnOnly.shots.toFixed(0)} shots; shot on every round ${rounds.all.toFixed(0)} (${rounds.large.toFixed(0)}), ${rounds.shots.toFixed(0)} shots`);
say(alone.large >= 10, `left alone, a winter lets go large slides (${alone.large.toFixed(0)})`);
say(rounds.large <= alone.large * 0.1, `shot on every round, hardly a large one comes by itself (${rounds.large.toFixed(1)} against ${alone.large.toFixed(0)})`);
say(rounds.all <= alone.all * 0.25, `and a quarter of the slides at most (${rounds.all.toFixed(0)} against ${alone.all.toFixed(0)})`);
if (failed) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
