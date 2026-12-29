import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { BOARD_SHARE, GuestState } from '../../src/sim/people';
import { NetEdge, SKI } from '../../src/sim/network';

// Snowboarders: some of the people who come to ski come with a board, and they do not choose their
// way as skiers do.
// 1. They are there: about a quarter of those on snow, fewest among the experts.
// 2. A flat stretch. The run most people take is given a long level stretch (on the map of ways
//    only: the ground is left alone, so nothing else changes). Skiers go on taking it as before;
//    people on boards, who would have to push along it with one foot out, mostly go another way.
// 3. A drag lift. Where a drag lift and a chairlift start side by side, fewer of those on boards take
//    the drag lift than skiers of their level do.
// 4. A snow park. More of those on boards ride it than skiers of their level do, and more of the
//    resort's visitors come with a board while it stands.
// Every comparison is made level by level: beginners and experts go different ways for reasons of
// their own, and there are not the same number of boards among them.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

interface Tally {
  /** descents, by level, of skiers and of boarders: all of them, and those of the stretch (or run) watched */
  all: number[][];
  on: number[][];
  /** lift rides, by level: all, and those on a drag lift (holders of a nursery ticket, who may ride nothing else, left out) */
  rides: number[][];
  drag: number[][];
  /** who came, by level */
  came: number[][];
}
const tally = (): Tally => ({ all: [[0, 0, 0, 0], [0, 0, 0, 0]], on: [[0, 0, 0, 0], [0, 0, 0, 0]], rides: [[0, 0, 0, 0], [0, 0, 0, 0]], drag: [[0, 0, 0, 0], [0, 0, 0, 0]], came: [[0, 0, 0, 0], [0, 0, 0, 0]] });
/** How many boarders there would have been on what is watched, had they chosen as the skiers of their level did. */
const expected = (all: number[][], on: number[][]): number => all[1].reduce((t, n, k) => t + (all[0][k] > 0 ? (n * on[0][k]) / all[0][k] : 0), 0);
const sum = (a: number[]): number => a.reduce((t, v) => t + v, 0);

/**
 * Play `days` winter days on a starter resort. `prepare` may change the resort before the first
 * day; `mark` is called after every step with the ways as they then are (they are drawn anew when
 * anything changes) and says which stretches are watched.
 */
const play = (days: number, prepare: (resort: Resort) => void, watched: (e: NetEdge, s: Session) => boolean, mark?: (s: Session) => void): Tally => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  prepare(resort);
  const s = new Session(resort, seed);
  s.fitFleet();
  s.news = (() => {}) as typeof s.news;
  const t = tally();
  const seenRun = new Set<string>();
  const seenRide = new Set<string>();
  const seenGuest = new Set<number>();
  const first = s.clock.day;
  while (s.clock.day < first + days) {
    s.step(2);
    mark?.(s);
    for (const g of s.people.guests) {
      if (g.kind !== SKI) continue;
      const b = g.board ? 1 : 0;
      if (!seenGuest.has(g.id)) {
        seenGuest.add(g.id);
        t.came[b][g.skill]++;
      }
      const e = g.edge;
      if (g.state === GuestState.Ride && g.lift && !g.nursery) {
        const key = `${g.id}:${g.rides}`;
        if (seenRide.has(key)) continue;
        seenRide.add(key);
        t.rides[b][g.skill]++;
        if (g.lift.type.family === 'drag') t.drag[b][g.skill]++;
        continue;
      }
      if (!e) continue;
      if (g.state === GuestState.Ski && e.kind === 'run' && e.who === SKI) {
        const key = `${g.id}:${e.run!.id}:${e.i0}:${g.runs}`;
        if (seenRun.has(key)) continue;
        seenRun.add(key);
        t.all[b][g.skill]++;
        if (watched(e, s)) t.on[b][g.skill]++;
      }
    }
  }
  return t;
};

console.log(`mountain ${seed}, winter: who comes with a board`);
const plain = play(3, () => {}, () => false);
{
  const boards = sum(plain.came[1]);
  const skis = sum(plain.came[0]);
  const share = boards / Math.max(1, boards + skis);
  const by = plain.came[1].map((n, k) => n / Math.max(1, n + plain.came[0][k]));
  say(share > 0.17 && share < 0.34, `three days: ${boards} of the ${boards + skis} who came to ski rode a board (${Math.round(share * 100)} %; by level ${by.map((v) => Math.round(v * 100)).join(', ')} %, meant ${BOARD_SHARE.map((v) => Math.round(v * 100)).join(', ')} %)`);
  say(by[3] < by[1] + 0.05, `fewer among the experts than among the many in the middle: ${Math.round(by[3] * 100)} % against ${Math.round(by[1] * 100)} %`);
}

console.log('a level stretch on the run most people take');
{
  let name = '';
  let id = -1;
  const pick = (resort: Resort): void => {
    const r = resort.runs.slice().sort((x, y) => y.length - x.length)[0];
    id = r.id;
    name = r.name;
  };
  // as it is: both kinds take it alike
  const before = play(3, pick, (e) => e.run!.id === id);
  // and with one stretch of it called level
  const after = play(
    3,
    pick,
    (e) => e.run!.id === id,
    (s) => {
      for (const e of s.people.net.edges) if (e.kind === 'run' && e.who === SKI && e.run!.id === id) e.flat = 260;
    },
  );
  const eb = expected(before.all, before.on);
  const ea = expected(after.all, after.on);
  const b = sum(before.on[1]);
  const a = sum(after.on[1]);
  say(eb > 20 && b > eb * 0.7 && b < eb * 1.4, `${name}, as it lies: ${b} descents on boards, where skiers' choices would have made it ${Math.round(eb)}`);
  // (on this mountain the other ways down are a nursery slope on a drag lift and a red run: a good many have no choice, and push)
  say(ea > 20 && a / ea < (b / eb) * 0.75, `the same run with 260 m of each stretch level: ${a} descents on boards, where skiers' choices would have made it ${Math.round(ea)}`);
  say(sum(after.on[0]) > sum(before.on[0]) * 0.75, `the skiers take it as before: ${sum(before.on[0])} descents, then ${sum(after.on[0])}`);
}

console.log('a drag lift beside a chairlift');
{
  // (beginners have nothing else to ride, on a board or on skis: the choice is made by those who can ski the runs of the chairlift)
  const able = (a: number[][]): number[][] => a.map((row) => row.map((v, k) => (k === 0 ? 0 : v)));
  const ed = expected(able(plain.rides), able(plain.drag));
  const d = sum(able(plain.drag)[1]);
  console.log(`     (by level, rides on the drag lift of all rides: on skis ${plain.drag[0].map((v, k) => `${v}/${plain.rides[0][k]}`).join(' ')}; on boards ${plain.drag[1].map((v, k) => `${v}/${plain.rides[1][k]}`).join(' ')})`);
  if (ed < 60) console.log(`  ok   too few of them ride it on this mountain to tell (${d} rides on boards, ${Math.round(ed)} by skiers' choices)`);
  else say(d < ed * 0.8, `three days, of those who have the choice: ${d} rides on the drag lift by people on boards, where skiers' choices would have made it ${Math.round(ed)}`);
}

console.log('a snow park');
{
  let parkName = '';
  let parkId = -1;
  const park = play(
    3,
    (resort) => {
      // the run a park may stand on that most people ride
      const r = resort.runs.filter((x) => !resort.featureIssue(x, 'park')).sort((a, b) => b.length - a.length)[0];
      if (!r) return;
      resort.setRunFeature(r.id, 'park');
      parkName = r.name;
      parkId = r.id;
    },
    (e) => e.run!.id === parkId,
  );
  if (parkId < 0) say(false, 'no run on this mountain takes a snow park');
  else {
    const without = play(3, () => {}, (e) => e.run!.id === parkId);
    const ep = expected(park.all, park.on);
    const p = sum(park.on[1]);
    say(ep > 20 && p > ep * 1.04, `${parkName} with a park: ${p} descents on boards, where skiers' choices would have made it ${Math.round(ep)}`);
    const ew = expected(without.all, without.on);
    const w = sum(without.on[1]);
    say(p / Math.max(1, ep) > w / Math.max(1, ew), `without the park the same run had ${w}, against ${Math.round(ew)} by skiers' choices`);
    const share = (t: Tally): number => sum(t.came[1]) / Math.max(1, sum(t.came[1]) + sum(t.came[0]));
    say(share(park) > share(plain), `more of the visitors come with a board while it stands: ${Math.round(share(park) * 100)} % against ${Math.round(share(plain) * 100)} %`);
  }
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
