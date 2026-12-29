import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Lift, Resort, Run } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { GuestState } from '../../src/sim/people';
import { FEET, SKI, homeAsItStands, tablesOf } from '../../src/sim/network';

// A lift that stops while people are on the mountain, and how people walk across open ground.
// 1. Summer. A hut stands below the top of the lift that carries walkers, a piste passes it, a long
//    path ends beside it. With every lift carrying, the way home "as things stand" is the tables' own.
//    At noon the lift is shut. The way home is then reckoned without it; nobody goes round and round
//    by the hut waiting for a ride that does not come (they used to, by the dozen, until night); those
//    who can walk down do, and the top is empty by the evening.
// 2. Winter. A lift stops for half an hour with a queue at its foot. Whoever gives up on the queue
//    stands where they are: nobody sets off on foot from its bottom station toward its top (they used
//    to: filed under the place the ride led to, they walked there in a straight line).
// 3. On a straight way across open ground people keep a little apart, and come together where it ends.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const begin = (): { resort: Resort; s: Session } => {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.news = (() => {}) as typeof s.news;
  return { resort, s };
};
const day = (s: Session): void => {
  const d = s.clock.day;
  while (s.clock.day === d) s.step(2);
};
const chair = (resort: Resort): Lift | undefined => resort.lifts.find((l) => l.type !== 'drag');

console.log('— summer: the lift is shut at noon —');
{
  const { resort, s } = begin();
  const p = s.people;
  s.jumpToSummer();
  s.step(0.01);
  // (a busier mountain than a new resort has, so that there is a crowd to go wrong)
  const boosts = resort.boosts.bind(resort);
  resort.boosts = () => {
    const b = boosts();
    b.walkers += 6;
    return b;
  };
  const lift = resort.lifts.find((l) => l.type !== 'drag' && l.summer);
  const top = lift ? lift.stations[lift.stations.length - 1] : null;
  let piste: Run | null = null;
  if (top) for (const r of resort.runs) if (Math.hypot(r.line[0] - top.x, r.line[2] - top.z) < 80 && (!piste || r.length > piste.length)) piste = r;
  // the hut: beside the piste, a little below the station
  let hut: ReturnType<Resort['addBuilding']> | null = null;
  if (piste) {
    for (const i of [6, 7, 8, 5, 9, 10, 11, 12]) {
      if (i + 1 >= piste.count) continue;
      const tx = piste.line[(i + 1) * 3] - piste.line[i * 3];
      const tz = piste.line[(i + 1) * 3 + 2] - piste.line[i * 3 + 2];
      const tl = Math.hypot(tx, tz) || 1;
      for (const side of [1, -1]) {
        const off = piste.width / 2 + 34;
        const plan = resort.planBuilding('hut', piste.line[i * 3] - (tz / tl) * off * side, piste.line[i * 3 + 2] + (tx / tl) * off * side);
        if (plan.issues.length) continue;
        hut = resort.addBuilding(plan, { name: 'Jausenstation' });
        break;
      }
      if (hut) break;
    }
  }
  // the path: from far off, ending beside the hut on the side away from the piste
  let trail: Run | null = null;
  if (hut && piste) {
    const near = Resort.nearestOn(piste, hut.x, hut.z);
    const ax = (hut.x - near.x) / Math.max(1, near.d);
    const az = (hut.z - near.z) / Math.max(1, near.d);
    let best: ReturnType<Resort['planTrail']> | null = null;
    for (const endOff of [55, 65, 45]) {
      for (let a = 0; a < 36; a++) {
        const dx = Math.sin((a / 36) * Math.PI * 2);
        const dz = Math.cos((a / 36) * Math.PI * 2);
        if (dx * ax + dz * az < 0.2) continue;
        for (const len of [1100, 900, 700]) {
          const ex = hut.x + dx * endOff;
          const ez = hut.z + dz * endOff;
          const pts: number[] = [];
          for (let k = 5; k >= 1; k--) pts.push(ex + dx * len * (k / 5) - dz * (k % 2 ? 1 : -1) * 70, ez + dz * len * (k / 5) + dx * (k % 2 ? 1 : -1) * 70);
          pts.push(ex, ez);
          const plan = resort.planTrail(pts);
          if (!plan.issues.length && (!best || plan.length > best.length)) best = plan;
        }
      }
      if (best) break;
    }
    if (best) trail = resort.addTrail(best, { name: 'Höhenweg' });
  }
  if (!lift || !top || !hut || !trail) console.log(`     (seed ${seed}: no lift for walkers, or no room for the hut and the path by its top; nothing to check here)`);
  else {
    s.step(0.01);
    console.log(`     ${lift.name}; a hut ${Math.round(Math.hypot(hut.x - top.x, hut.z - top.z))} m below its top; a path of ${Math.round(trail.length)} m ending by the hut`);
    day(s);
    // every lift carrying: the way home as things stand is the tables' own
    const d = s.clock.day;
    while (s.clock.hour < 11.5) s.step(2);
    {
      const net = p.net;
      const T = tablesOf(net, FEET);
      let worst = 0;
      for (let k = 0; k < 4; k++) {
        const now = homeAsItStands(net, FEET, k, net.gates[0].node);
        const table = T.homes[0][k];
        for (let n = 0; n < net.nodes.length; n++) {
          if (isFinite(now[n]) !== isFinite(table[n])) worst = Infinity;
          else if (isFinite(now[n])) worst = Math.max(worst, Math.abs(now[n] - table[n]));
        }
      }
      say(worst < 0.5, `with every lift carrying, the way home as things stand is the tables' own (largest difference ${worst.toFixed(2)} s)`);
    }
    while (s.clock.hour < 12) s.step(2);
    const upThere = (g: { x: number; z: number }): boolean => Math.hypot(g.x - top.x, g.z - top.z) < 320;
    const atNoon = p.guests.filter((g) => g.state !== GuestState.Gone && upThere(g)).length;
    resort.setLiftMode(lift.id, 'closed');
    s.step(30);
    {
      const net = p.net;
      const T = tablesOf(net, FEET);
      const node = net.stationNode(lift, lift.stations.length - 1);
      const walked = [0, 1, 2, 3].map((k) => homeAsItStands(net, FEET, k, net.gates[0].node)[node]);
      const counted = [0, 1, 2, 3].map((k) => T.homes[0][k][node]);
      const mins = (t: number): string => (isFinite(t) ? `${Math.round(t / 60)} min` : 'no way');
      console.log(`     from the top station, by level: the tables say ${counted.map(mins).join(' / ')}; with the lift standing ${walked.map(mins).join(' / ')}`);
      say(
        walked.every((t, k) => !isFinite(t) || t > counted[k] + 60),
        'with the lift standing the way home from its top is reckoned without it: longer for everyone, or none',
      );
    }
    // legs walked in a row by the hut, per person: a ride, a meal or leaving the place begins the count again
    const legs = new Map<number, number>();
    const last = new Map<number, number>();
    let circlers = 0;
    let most = 0;
    let walkingLate = 0;
    while (s.clock.day === d) {
      s.step(2);
      let late = 0;
      for (const g of p.guests) {
        if (g.state === GuestState.Gone) continue;
        if (!upThere(g) || g.state === GuestState.Eat || g.state === GuestState.Ride) {
          legs.delete(g.id);
          last.delete(g.id);
          continue;
        }
        if (g.state !== GuestState.Walk) {
          // (the same way walked again after a stretch of path is another way walked)
          last.delete(g.id);
          continue;
        }
        if (s.clock.hour >= 17) late++;
        const key = Math.round(g.wx1 * 7 + g.wz1 * 13 + g.wx0 * 3 + g.wz0);
        if (last.get(g.id) === key) continue;
        last.set(g.id, key);
        const n = (legs.get(g.id) ?? 0) + 1;
        legs.set(g.id, n);
        if (n === 8) circlers++;
        most = Math.max(most, n);
      }
      walkingLate = Math.max(walkingLate, late);
    }
    const y = p.history[p.history.length - 1];
    say(circlers === 0, `nobody goes round and round by the hut: ${circlers} people walked eight ways or more in a row up there (the most, ${most}); ${atNoon} were up there at noon`);
    // (a few come back along the path late in the day and cross the place on their way down; the session draws some of its numbers by chance, so no two days are quite the same)
    say(walkingLate <= 15, `from five o'clock at most ${walkingLate} are still walking about up there`);
    console.log(`     ${y.visitors} visitors that day, mood ${Math.round(y.mood)}, ${y.rescued} fetched by the patrol`);
  }
}

console.log('— winter: a lift stops with a queue at its foot —');
{
  const { resort, s } = begin();
  const p = s.people;
  const lift = chair(resort) ?? resort.lifts[0];
  if (!lift) console.log(`     (seed ${seed}: the mountain is handed over bare; nothing to check here)`);
  else {
    day(s);
    const d = s.clock.day;
    const base = lift.stations[0];
    const top = lift.stations[lift.stations.length - 1];
    const span = Math.hypot(top.x - base.x, top.z - base.z);
    let stopped = false;
    let gaveUp = 0;
    let uphill = 0;
    let longest = 0;
    const seen = new Set<number>();
    const queued = new Set<number>();
    // how far to the side of their straight way people on foot are, in the middle of it and where it ends
    let side = 0;
    let sideN = 0;
    let sideMax = 0;
    // (on skis they swing through easy turns where it goes down)
    let skiMax = 0;
    let endMax = 0;
    const walking = new Map<number, { x: number; z: number }>();
    while (s.clock.day === d) {
      s.step(2);
      if (!stopped && s.clock.hour >= 11) {
        stopped = true;
        resort.setLiftMode(lift.id, 'closed');
      }
      if (stopped && lift.mode === 'closed' && s.clock.hour >= 11.5) resort.setLiftMode(lift.id, 'auto');
      for (const g of p.guests) {
        const inQueue = g.state === GuestState.Queue && g.lift?.lift === lift && g.station === 0;
        if (inQueue) queued.add(g.id);
        else if (queued.delete(g.id) && g.state !== GuestState.Ride && lift.status !== 'running') gaveUp++;
        if (g.state === GuestState.Walk) {
          walking.set(g.id, { x: g.wx1, z: g.wz1 });
          const f = g.s / g.wlen;
          if (g.wlen >= 40 && f > 0.35 && f < 0.65) {
            const off = Math.abs(((g.x - g.wx0) * -(g.wz1 - g.wz0) + (g.z - g.wz0) * (g.wx1 - g.wx0)) / g.wlen);
            side += off;
            sideN++;
            if (g.onFoot) sideMax = Math.max(sideMax, off);
              else skiMax = Math.max(skiMax, off);
          }
          if (g.wlen > span * 0.6 && Math.hypot(g.wx0 - base.x, g.wz0 - base.z) < 150 && Math.hypot(g.wx1 - top.x, g.wz1 - top.z) < 300 && !seen.has(g.id)) {
            seen.add(g.id);
            uphill++;
            longest = Math.max(longest, g.wlen);
          }
        } else {
          const end = walking.get(g.id);
          if (end) {
            walking.delete(g.id);
            // (someone who has just arrived, and has not yet been put anywhere else)
            if (g.state === GuestState.Decide) endMax = Math.max(endMax, Math.hypot(g.x - end.x, g.z - end.z));
          }
        }
      }
    }
    const y = p.history[p.history.length - 1];
    say(gaveUp > 0, `${lift.name} stood from eleven to half past: ${gaveUp} people gave up on the queue at its foot`);
    say(uphill === 0, `none of them set off on foot from its bottom station toward its top (${uphill} did${uphill ? `, the longest way ${Math.round(longest)} m of the lift's ${Math.round(span)} m` : ''})`);
    say(sideN > 50 && side / sideN > 0.25 && sideMax <= 1.85 && skiMax <= 5.4, `on a straight way people keep apart: ${(side / Math.max(1, sideN)).toFixed(2)} m to the side on average in the middle of it, ${sideMax.toFixed(2)} m at most, on skis ${skiMax.toFixed(2)} m`);
    say(endMax < 0.05, `and come together where it ends (furthest from the end on arriving: ${endMax.toFixed(3)} m)`);
    console.log(`     ${y.visitors} visitors that day, mood ${Math.round(y.mood)}, ${y.rescued} fetched by the patrol`);
    void SKI;
  }
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
