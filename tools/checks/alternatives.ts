import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Lift, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { LIFT_TYPES, LiftTypeId, ropeSpeed } from '../../src/sim/liftTypes';
import { wishAt } from '../../src/ui/wishes';

// Do people look for a way round a queue? Hundreds must not stand at a gondola while a six-seater
// beside it, going to much the same place, has nobody waiting; nor may a chairlift that is the
// one way round the gondola to a popular piste carry nobody all day.
//   - two lifts from one foot to one top, the first throttled: the queue does not build at the
//     first while the second stands empty
//   - a way round in two rides (a lift half-way up, a second from there to the top): people who
//     want nothing that only the queueing lift reaches take the way round
//   - a lift run at a third is still worth riding: its ride is hardly longer
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const note = (text: string) => console.log(`     ${text}`);

const fresh = () => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  s.news = (() => {}) as typeof s.news;
  const A = resort.lifts.slice().sort((a, b) => b.length - a.length)[0];
  resort.setLiftPace(A.id, 'third');
  return { resort, s, A };
};
const tryLift = (resort: Resort, type: LiftTypeId, name: string, ends: Iterable<[{ x: number; z: number }, { x: number; z: number }]>): Lift | null => {
  for (const [a, b] of ends) {
    const plan = resort.planLift(type, [a, b]);
    if (plan.issues.length) continue;
    return resort.addLift(plan, { name }) as Lift;
  }
  return null;
};
const meanWait = (s: Session, l: Lift) => {
  const lr = s.people.lifts.get(l.id)!;
  return lr.waitN ? lr.waitSum / lr.waitN : 0;
};

console.log(`— two lifts from one foot to one top (mountain ${seed}) —`);
{
  const { resort, s, A } = fresh();
  const ux = (A.top.x - A.base.x) / A.length;
  const uz = (A.top.z - A.base.z) / A.length;
  const B = tryLift(
    resort,
    'chair4',
    'Twin',
    (function* (): Generator<[{ x: number; z: number }, { x: number; z: number }]> {
      for (const side of [45, -45, 60, -60, 80, -80, 100, -100]) for (const [back, short] of [[0, 0], [10, 10], [20, 30], [0, 40]]) yield [{ x: A.base.x - uz * side + ux * back, z: A.base.z + ux * side + uz * back }, { x: A.top.x - uz * side - ux * short, z: A.top.z + ux * side - uz * short }];
    })(),
  );
  if (!B) note('(no room for a second lift beside the first on this mountain: skipped)');
  else {
    let peak = 0;
    let ridesA = 0;
    let ridesB = 0;
    let waitA = 0;
    let waitB = 0;
    for (;;) {
      if (s.step(1).newDay) break;
      const a = s.people.lifts.get(A.id)!;
      peak = Math.max(peak, a.waitSeen(0, false));
      if (s.clock.hour < 16.4) {
        ridesA = a.ridesToday;
        ridesB = s.people.lifts.get(B.id)!.ridesToday;
        waitA = meanWait(s, A);
        waitB = meanWait(s, B);
      }
    }
    note(`${A.name} at a third: ${ridesA} rides, mean wait ${Math.round(waitA)} s, longest queue ${(peak / 60).toFixed(1)} min; ${B.name}: ${ridesB} rides, mean wait ${Math.round(waitB)} s`);
    say(waitA < 60, `the throttled lift's riders wait under a minute on average while its twin has room (${Math.round(waitA)} s; it was 100 s before people looked at the queue they were walking to)`);
    say(peak < 240, `its queue never reaches four minutes (${(peak / 60).toFixed(1)} min at its longest)`);
    say(ridesB > ridesA, `the twin carries the larger share (${ridesB} rides against ${ridesA})`);
  }
}

console.log('— a way round in two rides —');
{
  const { resort, s, A } = fresh();
  const run = resort.runs.slice().sort((a, b) => b.length - a.length)[0];
  const ux = (A.top.x - A.base.x) / A.length;
  const uz = (A.top.z - A.base.z) / A.length;
  const beside = (f: number, off: number, side: number) => {
    const i = Math.max(1, Math.min(run.count - 2, Math.floor(run.count * f)));
    const px = run.line[i * 3];
    const pz = run.line[i * 3 + 2];
    const tx = run.line[i * 3 + 3] - px;
    const tz = run.line[i * 3 + 5] - pz;
    const tl = Math.hypot(tx, tz) || 1;
    return { x: px - (tz / tl) * off * side, z: pz + (tx / tl) * off * side };
  };
  const B = tryLift(
    resort,
    'chair6',
    'Relief',
    (function* (): Generator<[{ x: number; z: number }, { x: number; z: number }]> {
      for (const f of [0.5, 0.55, 0.45, 0.6, 0.4]) for (const side of [1, -1]) for (const off of [run.width * 0.5 + 10, run.width * 0.5 + 18, run.width * 0.5 + 28]) for (const [bo, bs] of [[50, 1], [50, -1], [80, 1], [80, -1], [120, 1], [120, -1]]) yield [{ x: A.base.x - uz * bo * bs, z: A.base.z + ux * bo * bs }, beside(f, off, side)];
    })(),
  );
  const C = tryLift(
    resort,
    'chair4',
    'Lap',
    (function* (): Generator<[{ x: number; z: number }, { x: number; z: number }]> {
      for (const f of [0.5, 0.55, 0.45, 0.6]) for (const side of [1, -1]) for (const off of [run.width * 0.5 + 12, run.width * 0.5 + 22]) for (const tf of [0.03, 0.06, 0.1]) for (const ts of [1, -1]) for (const to of [run.width * 0.5 + 12, run.width * 0.5 + 24]) yield [beside(f, off, side), beside(tf, to, ts)];
    })(),
  );
  if (!B || !C) note('(the two lifts of the way round could not be built on this mountain: skipped)');
  else {
    // the chance each chooser gives the queueing lift, while its queue is long: the easy skiers who are not after
    // lunch want nothing that only that lift reaches (the black run and the hut at the top are for others)
    let easyN = 0;
    let easyP = 0;
    let goodN = 0;
    let goodP = 0;
    s.people.probe = (g, acts) => {
      if (g.goingHome || g.hunger > 0.8) return;
      const a = acts.find((x) => !isNaN(x.u) && x.e.kind === 'lift' && x.e.lift === A);
      const b = acts.find((x) => !isNaN(x.u) && x.e.kind === 'lift' && x.e.lift === B);
      if (!a || !b || s.people.lifts.get(A.id)!.waitFor(0, false) < 180) return;
      let best = -Infinity;
      for (const x of acts) if (!isNaN(x.u) && x.u > best) best = x.u;
      let sum = 0;
      for (const x of acts) if (!isNaN(x.u)) sum += Math.exp((x.u - best) / 0.25);
      const p = Math.exp((a.u - best) / 0.25) / sum;
      if (g.skill === 1) {
        easyN++;
        easyP += p;
      } else if (g.skill >= 2) {
        goodN++;
        goodP += p;
      }
    };
    s.people.wishToday.log = [];
    let peak = 0;
    let rides: number[] = [0, 0, 0];
    for (;;) {
      if (s.step(1).newDay) break;
      peak = Math.max(peak, s.people.lifts.get(A.id)!.waitSeen(0, false));
      if (s.clock.hour < 16.4) rides = [A, B, C].map((l) => s.people.lifts.get(l.id)!.ridesToday);
    }
    note(`${A.name} at a third: ${rides[0]} rides, longest queue ${(peak / 60).toFixed(1)} min; ${B.name} ${rides[1]} rides, ${C.name} ${rides[2]} rides`);
    if (easyN < 20) note(`(the first lift's queue was seldom over three minutes: ${easyN} choices seen, nothing to judge)`);
    else {
      say(easyP / easyN < 0.15, `with over three minutes to wait at ${A.name}, easy skiers who could go round by ${B.name} and ${C.name} join the queue ${Math.round((easyP / easyN) * 100)} times in 100 (${easyN} choices)`);
      if (goodN) note(`the better skiers, who want the black run that only ${A.name} reaches, join it ${Math.round((goodP / goodN) * 100)} times in 100 (${goodN} choices)`);
    }
    say(rides[2] > 120, `the second leg of the way round is ridden (${rides[2]} rides on ${C.name})`);
    // and the tally says how they got onto the run: the first leg sets them down beside it half-way down, a short walk across
    const day = s.people.wishYesterday;
    const t = day.aims.get(`run:${run.id}`);
    const byB = t?.lifts.get(B.id) ?? 0;
    const text = wishAt({ day, when: 'yesterday' }, resort, t?.aim.x ?? 0, t?.aim.z ?? 0);
    note(text);
    // (whoever rode on up the second leg came onto it at the top: the ones set down beside its middle are those whose last ride was the first leg)
    const lastB = (day.log ?? []).filter((j) => j.key === `run:${run.id}` && j.lifts[j.lifts.length - 1] === B.id).length;
    say(!!t && lastB > 50 && Math.abs(t.part - lastB) <= lastB * 0.05, `${run.name}: of ${t?.rode} who rode to it, ${t?.part} came onto it part-way down; ${lastB} got there off the ${B.name}, which ends beside its middle (${byB} rode it on the way)`);
    say(!!t && t.afoot / t.rode > 5 && t.afoot / t.rode < 200, `and they walked ${Math.round((t?.afoot ?? 0) / (t?.rode || 1))} m from the lift to it, on average`);
    say(/part-way down/.test(text), 'which the map says in words when the place is pointed at');
  }
}

console.log('— a lift run with fewer chairs —');
{
  for (const id of ['chair', 'chair4', 'gondola'] as LiftTypeId[]) {
    const t = LIFT_TYPES[id];
    const full = ropeSpeed(t, 'full');
    const third = ropeSpeed(t, 'third');
    say(full / third <= 1.2, `${t.name}: the ride at a third takes ${Math.round((full / third - 1) * 100)} % longer than at full (a lift nobody rides must not become a lift nobody would ride)`);
  }
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
