import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Building, Resort, Run } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { AUTUMN_FIRST, SPRING_FIRST, YEAR_DAYS } from '../../src/sim/clock';
import { DEPOT_SNOW } from '../../src/sim/extras';

// The snow depot. Its heap is spread on the runs round it when the frost comes back in autumn
// (after as many freezing mornings as the owner's rule asks for), on the first morning of winter,
// or only on the owner's word. The snow lies on the stretch of each run within reach, with no
// cannons on it, counts as snow there, and a run that lies wholly within reach is skied on it
// while the mountain round it is green. The next heap is built when the winter ends.
//
//   pnpm dlx tsx tools/checks/depot.ts [mountain=2]
const seed = Number(process.argv[2] ?? 2);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

interface Seen {
  /** the day of the year (from 0) the heap went out, or -1 */
  spreadOn: number;
  /** on that day at noon: what the depot's snow and the snow alone come to on the run, and what the run is used as */
  kept: number;
  alone: number;
  counted: number;
  use: string;
  people: number;
  cannons: boolean;
  news: string[];
  /** by the second morning of the next winter */
  heapInWinter: boolean | undefined;
  keptInWinter: number;
  /** on the first morning of the spring after */
  heapInSpring: boolean | undefined;
  saved: { kept?: number[]; heap?: boolean };
  loaded: { kept: number; from: number; to: number; heap: boolean | undefined };
  reach: string[];
}

/** A year and a half of the starter resort with a depot beside its shortest run, under one of the three rules; `hand` is the day of the year it is spread by hand. */
function play(rule: number, hand = -1): Seen {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const s = new Session(resort, seed);
  const news: string[] = [];
  s.news = ((t: string) => news.push(t)) as typeof s.news;
  resort.setRules({ depot: rule });
  const run: Run = resort.runs.slice().sort((a, b) => a.length - b.length)[0];
  const mid = Math.floor(run.count / 2);
  let depot: Building | null = null;
  let reach: string[] = [];
  for (let a = 0; a < 24 && !depot; a++) {
    for (const d of [60, 100, 160, 240]) {
      const plan = resort.planBuilding('depot', run.line[mid * 3] + Math.sin((a / 24) * Math.PI * 2) * d, run.line[mid * 3 + 2] + Math.cos((a / 24) * Math.PI * 2) * d);
      if (plan.issues.length) continue;
      reach = plan.notes.filter((n) => n.startsWith('Its snow covers'));
      depot = resort.addBuilding(plan, { name: 'Schneedepot' });
      break;
    }
  }
  if (!depot) throw new Error('no place for a depot on this mountain');
  const w = s.weather;
  const depthAt = (x: number, z: number): number => resort.snow.depthAt(w, x, z);
  const out: Seen = { spreadOn: -1, kept: 0, alone: 0, counted: 0, use: '', people: 0, cannons: run.cannons, news, heapInWinter: undefined, keptInWinter: 0, heapInSpring: undefined, saved: {}, loaded: { kept: 0, from: 0, to: 0, heap: undefined }, reach };
  let noon = false;
  while (s.clock.day <= YEAR_DAYS + SPRING_FIRST + 1) {
    s.step(2);
    const doy = (s.clock.day - 1) % YEAR_DAYS;
    if (hand >= 0 && s.clock.day <= YEAR_DAYS && doy === hand && s.clock.hour >= 8 && depot.heap) s.spreadHeap(depot, 'hand');
    if (out.spreadOn < 0 && run.kept > 1) out.spreadOn = s.clock.day <= YEAR_DAYS ? doy : YEAR_DAYS + doy;
    if (out.spreadOn >= 0 && !noon && s.clock.hour >= 12) {
      noon = true;
      out.kept = run.kept;
      out.counted = resort.runDepth(run, mid, depthAt);
      out.alone = resort.runDepth({ ...run, kept: 0, made: 0 }, mid, depthAt);
      out.use = run.use;
      out.people = s.people.guests.filter((g) => g.state !== 8).length;
      // what a saved resort keeps of it, and what comes back
      const data = JSON.parse(JSON.stringify(resort.serialize()));
      out.saved = { kept: data.runs.find((r: { id?: number }) => r.id === run.id)?.kept, heap: data.buildings.find((b: { kind: string }) => b.kind === 'depot')?.heap };
      const again = new Resort(generateWorld(seed), scatterWorld(world).forestDensity);
      again.restore(data);
      const r2 = again.runs.find((r) => r.id === run.id);
      const b2 = again.buildings.find((b) => b.kind === 'depot');
      out.loaded = { kept: r2?.kept ?? 0, from: r2?.keptFrom ?? 0, to: r2?.keptTo ?? 0, heap: b2?.heap };
    }
    if (s.clock.day === YEAR_DAYS + 2 && s.clock.hour >= 8 && out.heapInWinter === undefined) {
      out.heapInWinter = depot.heap;
      out.keptInWinter = run.kept;
    }
    if (s.clock.day === YEAR_DAYS + SPRING_FIRST + 1 && s.clock.hour >= 8) {
      out.heapInSpring = depot.heap;
      break;
    }
  }
  return out;
}

const day = (doy: number): string => (doy < 0 ? 'never' : doy >= YEAR_DAYS ? `day ${doy - YEAR_DAYS + 1} of the next winter` : doy >= AUTUMN_FIRST ? `day ${doy - AUTUMN_FIRST + 1} of 5 of the autumn` : `day ${doy + 1} of the year`);

console.log(`mountain ${seed}: a depot beside the shortest run of the starter resort\n`);
const frost = play(1);
console.log(`     within reach: ${frost.reach.join(' | ')}`);
say(frost.reach.some((n) => n.includes('covers all of')), 'the plan says before it is paid for how much of each run its snow covers');
say(frost.spreadOn >= AUTUMN_FIRST && frost.spreadOn < YEAR_DAYS, `rule "1 frost": the heap went out on ${day(frost.spreadOn)}`);
say(!frost.cannons, 'there are no cannons on the run');
say(frost.kept > DEPOT_SNOW - 4 && frost.counted - frost.alone > DEPOT_SNOW - 4, `at noon that day ${frost.kept.toFixed(0)} cm from the depot lie on it and count: ${frost.counted.toFixed(0)} cm on the run where the snow alone is ${frost.alone.toFixed(0)} cm`);
say(frost.use === 'ski' && frost.people > 20, `the run is used as "${frost.use}" that day, with ${frost.people} people on the mountain`);
say(frost.news.some((n) => /its heap is spread/.test(n)), `the news said so: "${frost.news.find((n) => /heap is spread/.test(n)) ?? ''}"`);
say(Array.isArray(frost.saved.kept) && frost.saved.heap === false && Math.abs(frost.loaded.kept - frost.kept) < 0.2 && frost.loaded.to > frost.loaded.from && frost.loaded.heap === false, `a saved resort keeps it (${JSON.stringify(frost.saved.kept)}) and a loaded one has it again (${frost.loaded.kept.toFixed(1)} cm on ${Math.round(frost.loaded.from)}–${Math.round(frost.loaded.to)} m, the heap gone)`);
say(frost.heapInWinter === false && frost.heapInSpring === true, 'the heap is gone through the winter, and a new one lies under its cover on the first morning of spring');

const two = play(2);
say(two.spreadOn >= frost.spreadOn && two.spreadOn <= YEAR_DAYS, `rule "2 frosts" (the usual): the heap went out on ${day(two.spreadOn)}, not before the one-frost heap; the first morning of winter at the latest`);

const winter = play(0);
say(winter.spreadOn === YEAR_DAYS, `rule "Winter": nothing before it; the heap went out on ${day(winter.spreadOn)}`);

const hand = play(-1);
say(hand.spreadOn < 0 && hand.heapInWinter === true && hand.keptInWinter === 0, 'rule "By hand": nothing by itself; the heap still lies under its cover on the second morning of winter');

const early = play(-1, AUTUMN_FIRST + 2);
say(early.spreadOn === AUTUMN_FIRST + 2 && early.use === 'ski', `by hand in late October: out on ${day(early.spreadOn)}, and the run is skied that day (${early.kept.toFixed(0)} cm at noon)`);
say(early.keptInWinter < early.kept - 5, `spread before the frost, less of it is left when winter comes: ${early.keptInWinter.toFixed(0)} cm of ${early.kept.toFixed(0)}`);

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
