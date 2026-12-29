/**
 * How people come down a run, and the tracks they leave: they use the width of it, each a part of
 * their own, nobody jumps sideways where a run bends or meets another; a track follows its skier
 * without a gap, new snow fills it and the snowcats wipe it out.
 * Run: pnpm dlx tsx tools/checks/tracks.ts [mountain]
 */
import { Session } from '../../src/game/session';
import { scatterWorld } from '../../src/gen/scatter';
import { generateWorld } from '../../src/gen/terrain';
import { createTracks } from '../../src/render/tracks';
import { RUN_STEP, Resort } from '../../src/sim/resort';

const seed = Number(process.argv[2] ?? 7);
let bad = 0;
const ok = (good: boolean, what: string): void => {
  if (!good) bad++;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`);
};
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
if (!resort.runs.length) {
  console.log('This mountain starts with nothing built; tracks are checked on the mountains that begin with a resort.');
  process.exit(0);
}
const s = new Session(resort, seed);
s.fitFleet();
s.clock.speed = 1;
while (s.clock.hour < 9.8) s.step(1);
const tracks = createTracks(world);
const under = { deep: 1, run: -1 };
const was = new Map<object, { x: number; z: number; on: boolean; v: number }>();
const across = new Map<number, number[]>();
let steps = 0;
let jumps = 0;
let worst = 0;
let out = 0;
for (let t = 0; t < 900; t += 0.1) {
  s.step(0.1);
  for (const g of s.people.guests) {
    const run = g.edge?.kind === 'run' && g.edge.run ? g.edge.run : null;
    const w = was.get(g);
    if (run && w?.on) {
      steps++;
      const d = Math.hypot(g.x - w.x, g.z - w.z);
      // (whoever falls has no speed any more, and has just come here with what they had)
      const v = Math.max(g.speed, w.v);
      worst = Math.max(worst, d - v * 0.1);
      if (d > v * 0.1 * 2.2 + 0.6) jumps++;
    }
    was.set(g, { x: g.x, z: g.z, on: !!run, v: g.speed });
    if (!run) {
      tracks.lift(g);
      continue;
    }
    under.run = run.id;
    tracks.pass(g, g.x, g.z, Math.atan2(g.hx, g.hz), g.board ? 'board' : 'skis', 0, () => under);
    if (Math.round(t * 10) % 20 === 0) {
      const i = Math.min(run.count - 2, Math.floor(g.s / RUN_STEP)) * 3;
      const dx = run.line[i + 3] - run.line[i];
      const dz = run.line[i + 5] - run.line[i + 2];
      const o = ((g.x - run.line[i]) * -dz + (g.z - run.line[i + 2]) * dx) / (Math.hypot(dx, dz) || 1);
      if (!across.has(run.id)) across.set(run.id, []);
      across.get(run.id)!.push(o);
      if (Math.abs(o) > run.width / 2 + 1 && g.over >= 1) out++;
    }
  }
  tracks.update(0, 0.1 / 480, true);
}
ok(steps > 5000 && jumps === 0, `nobody jumps sideways: ${jumps} times in ${steps} steps, at most ${worst.toFixed(2)} m more than their speed`);
let all = 0;
for (const run of resort.runs) {
  const list = (across.get(run.id) ?? []).sort((a, b) => a - b);
  all += list.length;
  if (list.length < 400) continue;
  const wide = list[Math.floor(list.length * 0.95)] - list[Math.floor(list.length * 0.05)];
  ok(wide > run.width * 0.25, `${run.name}, ${run.width.toFixed(0)} m wide: nine in ten ski within ${wide.toFixed(0)} m of its width`);
}
ok(out / Math.max(1, all) < 0.01, `beside the run: ${((out / Math.max(1, all)) * 100).toFixed(2)} % of the time`);
const a = tracks.look();
ok(a.pieces > 1000 && a.longest < 8, `${a.pieces} pieces of track, the longest ${a.longest.toFixed(1)} m`);
ok(a.gap < 0.01, `they lie on the ground (${a.gap.toFixed(4)} m off it at most)`);
const [id, n] = [...a.runs].sort((p, q) => q[1] - p[1])[0];
tracks.wipe(id, 0.5);
const half = tracks.look().runs.get(id) ?? 0;
ok(half > n * 0.35 && half < n * 0.65, `half a run groomed: ${half} of its ${n} pieces are left`);
tracks.wipe(id, 1);
ok(!tracks.look().runs.get(id), 'groomed altogether: none');
tracks.update(0.12, 0, true);
ok(tracks.look().pieces === 0, 'twelve centimetres of new snow: every track filled');
process.exit(bad ? 1 : 0);
