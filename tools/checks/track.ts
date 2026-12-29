import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort, Run, RunPlan, TRACK_SET_PER_M } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { GuestState } from '../../src/sim/people';
import { TRACK_PASS } from '../../src/sim/economy';
import { XC } from '../../src/sim/network';

// A cross-country track and the people who come for it.
// A trail laid as a cross-country track on the gentle ground by the village: while snow lies on
// it, tracks are set and cross-country skiers come. They buy the track pass, ski out along it and
// back, and go home; they ride no lift and are never on a piste. Every one of them is counted
// where they are, every two seconds.
// 1. Winter: they come, they are on the track, each pays the pass, setting the tracks costs what it says.
// 2. The same trail kept as a footpath through the winter: nobody comes on cross-country skis.
// 3. Summer: the snow is gone, the track is a footpath like any other, and nobody skis it.
// 4. It may not be laid up a mountainside.
// 5. A saved resort holds it, and gives it back as a track.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

/** A track along the hillside from near where people arrive: at each step it turns the way that keeps it most level. The longest that can be laid. */
const lay = (resort: Resort): RunPlan | null => {
  const gate = resort.waysIn()[0];
  let best: RunPlan | null = null;
  for (let start = 0; start < 12; start++) {
    const a0 = (start / 12) * Math.PI * 2;
    for (const want of [2600, 1800, 1200, 800]) {
      let x = gate.x + Math.cos(a0) * 70;
      let z = gate.z + Math.sin(a0) * 70;
      let a = a0;
      const pts = [x, z];
      for (let d = 0; d < want; d += 110) {
        let pick = a;
        let least = Infinity;
        for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
          const nx = x + Math.cos(a + turn) * 110;
          const nz = z + Math.sin(a + turn) * 110;
          const dh = Math.abs(world.heightAt(nx, nz) - world.heightAt(x, z)) + Math.abs(turn) * 2;
          if (dh < least) {
            least = dh;
            pick = a + turn;
          }
        }
        a = pick;
        x += Math.cos(a) * 110;
        z += Math.sin(a) * 110;
        pts.push(x, z);
      }
      const p = resort.planTrail(pts, true);
      if (!p.issues.length && (!best || p.length > best.length)) best = p;
      if (best && best.length >= want * 0.9) break;
    }
  }
  return best;
};

interface Seen {
  /** everyone who came on cross-country skis */
  came: Set<number>;
  /** samples of them: on the track, on foot between it and where they arrived, at a table, and anywhere else */
  onTrack: number;
  afoot: number;
  eating: number;
  astray: number;
  /** on a lift, or queueing for one */
  lifts: number;
  /** the farthest any of them got along the track, m */
  far: number;
  /** left on the mountain when the day ends */
  leftOver: number;
}
const watch = (s: Session, track: Run, days: number): Seen => {
  const seen: Seen = { came: new Set(), onTrack: 0, afoot: 0, eating: 0, astray: 0, lifts: 0, far: 0, leftOver: 0 };
  const first = s.clock.day;
  while (s.clock.day < first + days) {
    const day = s.clock.day;
    s.step(2);
    if (s.clock.day !== day) continue;
    for (const g of s.people.guests) {
      if (g.kind !== XC) continue;
      seen.came.add(g.id);
      if (g.state === GuestState.Ride || g.state === GuestState.Queue) seen.lifts++;
      else if (g.state === GuestState.Ski && g.edge?.kind === 'run') {
        if (g.edge.run === track && g.edge.who === XC) {
          seen.onTrack++;
          seen.far = Math.max(seen.far, g.s);
        } else seen.astray++;
      } else if (g.state === GuestState.Eat) seen.eating++;
      else seen.afoot++;
    }
    if (s.clock.hour > 21 && s.clock.hour < 21.2) seen.leftOver = Math.max(seen.leftOver, s.people.guests.filter((g) => g.kind === XC && g.state !== GuestState.Gone).length);
  }
  return seen;
};
const begin = (): { resort: Resort; s: Session } => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.news = (() => {}) as typeof s.news;
  return { resort, s };
};

console.log(`mountain ${seed}, winter: a cross-country track by the village`);
let saved: ReturnType<Resort['serialize']> | null = null;
{
  const { resort, s } = begin();
  const plan = lay(resort);
  if (!plan) say(false, 'no gentle line for a track was found by the village');
  else {
    const track = resort.addTrail(plan);
    s.step(2);
    say(track.track === true && track.use === 'track', `${track.name}, ${Math.round(track.length)} m, steepest ${Math.round(track.maxGrade * 100)} %: tracks are set on it this morning (it is "${track.use}" today, ${Math.round(track.white * 100)} % of it under snow)`);
    const before = s.economy.days.length;
    const seen = watch(s, track, 3);
    const days = s.economy.days.slice(before);
    const income = days.reduce((t, d) => t + (d.inc.track ?? 0), 0);
    const n = seen.came.size;
    say(n > 60, `three days: ${n} people came on cross-country skis (${s.people.nordicYesterday} on the last day; ${Math.round(s.people.expectedNordic)} a day expected)`);
    say(seen.onTrack > 0 && seen.astray === 0 && seen.lifts === 0, `where they were, looked at every two seconds: on the track ${seen.onTrack} times, on foot to and from it ${seen.afoot}, at a table ${seen.eating}; on a piste or a path ${seen.astray}, on a lift or in its queue ${seen.lifts}`);
    say(seen.far > track.length * 0.6, `they ski out along it: the farthest got ${Math.round(seen.far)} m of its ${Math.round(track.length)} m`);
    say(seen.leftOver === 0, `and are gone by the evening: ${seen.leftOver} left at nine`);
    say(Math.abs(income - n * TRACK_PASS) <= TRACK_PASS * 3, `each paid the track pass: € ${Math.round(income)} in the books for ${n} people at € ${TRACK_PASS}`);
    const tend = days.reduce((t, d) => t + (d.cost.trails ?? 0), 0);
    say(Math.abs(tend - 3 * track.length * TRACK_SET_PER_M) < 1, `setting the tracks: € ${Math.round(tend)} over the three days (€ ${TRACK_SET_PER_M} a metre a day)`);
    const skiers = days.reduce((t, d) => t + d.visitors, 0) - n;
    say(skiers > n, `the pistes are skied as before: ${skiers} other visitors in the three days`);
    saved = resort.serialize();

    console.log('the same trail kept as a footpath through the winter');
    resort.setRunRule(track.id, 'path');
    const d0 = s.clock.day;
    while (s.clock.day === d0) s.step(2);
    s.step(2);
    const kept = watch(s, track, 1);
    say(track.use === 'path' && kept.came.size === 0, `it is "${track.use}" now, and ${kept.came.size} came on cross-country skis`);
  }
}

console.log('a hut beside the track');
{
  const { resort, s } = begin();
  const plan = lay(resort);
  if (plan) {
    const track = resort.addTrail(plan);
    // by the track, a little way past its middle
    const i = Math.floor(track.count * 0.55);
    const mx = track.line[i * 3];
    const mz = track.line[i * 3 + 2];
    let hut = null;
    for (let r = 14; r <= 44 && !hut; r += 6)
      for (let k = 0; k < 12 && !hut; k++) {
        const p = resort.planBuilding('hut', mx + Math.cos((k / 12) * Math.PI * 2) * r, mz + Math.sin((k / 12) * Math.PI * 2) * r);
        if (!p.issues.length) hut = resort.addBuilding(p);
      }
    if (!hut) say(false, 'no room for a hut by the track');
    else {
      s.step(2);
      const seen = watch(s, track, 2);
      say(seen.eating > 0, `cross-country skiers stop at it: seen at its tables ${seen.eating} times in two days (${seen.came.size} came; on the track ${seen.onTrack} times, astray ${seen.astray}, on a lift ${seen.lifts})`);
      say(seen.astray === 0 && seen.lifts === 0 && seen.leftOver === 0, `and still keep to the track and go home: ${seen.leftOver} left at nine`);
    }
  }
}

console.log('summer');
{
  const { resort, s } = begin();
  const plan = lay(resort);
  if (plan) {
    const track = resort.addTrail(plan);
    s.jumpToSummer();
    for (const l of resort.lifts) if (l.type !== 'drag') resort.setLiftSummer(l.id, true);
    s.step(2);
    const seen = watch(s, track, 2);
    let walked = 0;
    const d0 = s.clock.day;
    while (s.clock.day === d0) {
      s.step(2);
      for (const g of s.people.guests) if (g.state === GuestState.Ski && g.edge?.run === track) walked++;
    }
    say(track.use === 'path' && seen.came.size === 0, `the snow is gone: it is "${track.use}", and ${seen.came.size} came on cross-country skis`);
    say(walked > 0, `walkers use it as a footpath: seen on it ${walked} times in a day`);
  }
}

console.log('where it may be laid');
{
  const { resort } = begin();
  const lift = resort.lifts.find((l) => l.type !== 'drag')!;
  const steep = resort.planTrail([lift.base.x + 30, lift.base.z + 30, lift.top.x + 30, lift.top.z + 30], true);
  const path = resort.planTrail([lift.base.x + 30, lift.base.z + 30, lift.top.x + 30, lift.top.z + 30]);
  say(steep.issues.some((t) => /too steep for a cross-country track/.test(t)), `straight up under the chairlift: refused (${steep.issues[0] ?? 'no reason given'})`);
  say(!path.issues.some((t) => /cross-country/.test(t)), 'the same line as a footpath is not held to that');
}

console.log('saving');
{
  if (saved) {
    const resort = new Resort(world, density);
    resort.restore(saved);
    const t = resort.trails.find((r) => r.track);
    say(!!t && t.use === 'track', `a saved resort gives the track back: ${t ? `${t.name}, "${t.use}"` : 'not found'}`);
    // a save made before there were tracks: its trails are footpaths
    const old = JSON.parse(JSON.stringify(saved)) as NonNullable<typeof saved>;
    for (const tr of old.trails ?? []) {
      delete tr.track;
      if (tr.is === 'track') delete tr.is;
    }
    const again = new Resort(world, density);
    again.restore(old);
    say(again.trails.length === (saved as NonNullable<typeof saved>).trails!.length && again.trails.every((r) => !r.track && r.use !== 'track'), 'a save from before there were tracks loads, its trails footpaths');
  } else say(false, 'nothing was saved');
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
