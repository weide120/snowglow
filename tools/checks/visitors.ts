import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Session } from '../../src/game/session';
import { sunsetHour } from '../../src/sim/clock';
import { GuestState } from '../../src/sim/people';
import { BUILDING_TYPES, Building, BuildingKind, BuildingPlan, Resort } from '../../src/sim/resort';
import { SIGHTS } from '../../src/sim/sights';

// Nobody is counted at a building who was not there. The rink, the baths, a platform, a rope
// course: every visitor in their books is someone who walked up to the door, and while they are
// there they are on the map, at the place. The same for those who "came up for the view" and
// those who "stayed for the sunset". A place nobody can get to has no visitors and says so.
//
// The count is taken twice, apart: the books' own, and by watching the mountain every two seconds
// and noting who stands where.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

/** The first place a building of this kind can stand, looking outward from a point; `far`: no nearer than this to any run, station or way in. */
const spot = (resort: Resort, kind: BuildingKind, cx: number, cz: number, far = 0, reach = 900): BuildingPlan | null => {
  for (let r = 0; r <= reach; r += 30) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / 30));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (far > 0) {
        if (Math.hypot(x - world.village.x, z - world.village.z) < 480 + far) continue;
        if (resort.lifts.some((l) => l.stations.some((s) => Math.hypot(s.x - x, s.z - z) < 180 + far))) continue;
        if ([...resort.runs, ...resort.trails].some((run) => Resort.nearestOn(run, x, z).d < 90 + run.width / 2 + far)) continue;
      }
      const p = resort.planBuilding(kind, x, z);
      if (!p.issues.length) return p;
    }
  }
  return null;
};

interface Watch {
  /** who has been seen at each thing to see, by the building's number */
  at: Map<number, Set<number>>;
  /** who has been seen there, but standing somewhere else */
  astray: number;
  /** people on foot who came to look, seen at a table */
  gazing: Map<number, Set<number>>;
  /** seen sitting on for the sunset */
  staying: Map<number, Set<number>>;
}
const watch = (): Watch => ({ at: new Map(), astray: 0, gazing: new Map(), staying: new Map() });
const note = (m: Map<number, Set<number>>, id: number, who: number): void => {
  let set = m.get(id);
  if (!set) m.set(id, (set = new Set()));
  set.add(who);
};
/** Look at everyone on the mountain once. */
const look = (s: Session, resort: Resort, w: Watch): void => {
  for (const g of s.people.guests) {
    if (g.state !== GuestState.Eat) continue;
    if (g.at) {
      note(w.at, g.at.id, g.id);
      const reach = g.at.kind === 'bridge' ? resort.bridgeOf(g.at).length + 12 : BUILDING_TYPES[g.at.kind].radius * 1.5 + 14;
      if (Math.hypot(g.x - g.at.x, g.z - g.at.z) > reach) w.astray++;
    } else if (g.hut) {
      if (g.gazer) note(w.gazing, g.hut.id, g.id);
      if (g.staying) note(w.staying, g.hut.id, g.id);
    }
  }
};
/** Play `n` days, looking every two seconds; `each` is told at each day's end. */
const play = (s: Session, resort: Resort, n: number, each: (w: Watch, day: number) => void): void => {
  let w = watch();
  let d = 0;
  while (d < n) {
    const day = s.clock.day;
    look(s, resort, w);
    if (s.step(2).newDay) {
      each(w, day);
      w = watch();
      d++;
    }
  }
};
const named = (resort: Resort, id: number): Building => resort.buildings.find((b) => b.id === id)!;

// ───────────────────────────── winter ─────────────────────────────
{
  console.log(`mountain ${seed}, winter: a rink and baths in the village, a restaurant and a platform at the top, a coaster out of everyone's way`);
  const resort = new Resort(world, density);
  resort.buildStarter();
  const top = resort.lifts.reduce((a, b) => (b.top.y > a.top.y ? b : a));
  const v = world.village;
  const ids: Partial<Record<BuildingKind, number>> = {};
  for (const [kind, x, z] of [['rink', v.x, v.z], ['spa', v.x, v.z], ['restaurant', top.top.x, top.top.z], ['view', top.top.x, top.top.z]] as [BuildingKind, number, number][]) {
    const p = spot(resort, kind, x, z);
    if (p) ids[kind] = resort.addBuilding(p).id;
    else say(false, `nowhere found for a ${kind}`);
  }
  const lost = spot(resort, 'coaster', v.x, v.z, 60, 1500);
  if (lost) ids.coaster = resort.addBuilding(lost).id;
  else say(false, 'nowhere out of the way found for a coaster');
  const s = new Session(resort, seed);
  s.fitFleet();
  s.news = () => {};
  s.clock.speed = 1;
  // (a table that looks west over something worth seeing: the sunset is watched from it)
  if (ids.restaurant !== undefined) {
    const rest = named(resort, ids.restaurant);
    rest.view = Math.max(rest.view, 0.8);
    rest.sunset = Math.max(rest.sunset, 0.8);
  }
  const eco = s.economy;
  const sum = { visits: 0, seen: 0, astray: 0, looked: 0, gazing: 0, stayed: 0, sitting: 0, lostVisits: 0, fun: 0 };
  const perKind = new Map<string, number>();
  let mismatch = '';
  play(s, resort, 5, (w, day) => {
    for (const b of resort.buildings) {
      if (b.owner) continue;
      const st = SIGHTS[b.kind];
      if (st) {
        const book = eco.visits.get(b.id)?.n ?? 0;
        const seen = w.at.get(b.id)?.size ?? 0;
        sum.visits += book;
        sum.seen += seen;
        perKind.set(b.kind, (perKind.get(b.kind) ?? 0) + book);
        if (book !== seen && !mismatch) mismatch = `day ${day}, ${b.name}: ${book} in the books, ${seen} seen there`;
        if (b.id === ids.coaster) sum.lostVisits += book;
      }
      if (b.id === ids.restaurant) {
        sum.looked += eco.sights.get(b.id)?.n ?? 0;
        sum.gazing += w.gazing.get(b.id)?.size ?? 0;
        sum.stayed += eco.sunsets.get(b.id)?.n ?? 0;
        sum.sitting += w.staying.get(b.id)?.size ?? 0;
      }
    }
    sum.astray += w.astray;
    sum.fun += eco.days[eco.days.length - 1]?.inc.fun ?? 0;
  });
  say(sum.visits > 0 && !mismatch, mismatch || `five days: ${sum.visits} visits in the books of the things to see, ${sum.seen} people seen at them (${[...perKind].map(([k, n]) => `${k} ${n}`).join(', ')}); takings € ${Math.round(sum.fun)}`);
  say(sum.astray === 0, `everyone counted at one of them stood at it: ${sum.astray} seen elsewhere`);
  if (ids.rink !== undefined && ids.spa !== undefined) say((perKind.get('rink') ?? 0) > 0 && (perKind.get('spa') ?? 0) > 0, `the rink and the baths, a walk from where people arrive, had visitors: ${perKind.get('rink') ?? 0} and ${perKind.get('spa') ?? 0}`);
  if (ids.view !== undefined) say((perKind.get('view') ?? 0) > 0, `the platform by the top station had visitors: ${perKind.get('view') ?? 0}`);
  if (ids.coaster !== undefined) {
    const b = named(resort, ids.coaster);
    say(sum.lostVisits === 0 && !!b.idle, `the coaster ${Math.round(Math.hypot(b.x - v.x, b.z - v.z))} m from the village, with no run, station or way in near it: ${sum.lostVisits} visitors, and it is marked as out of reach (${b.idle ? 'yes' : 'no'})`);
    const paid = eco.payback(b.id);
    say(Math.abs(paid.net + b.cost * 0.0006 * 5) < 1, `nobody is paid to mind it while nobody can get to it: its five days cost € ${Math.round(-paid.net)}, the upkeep alone`);
  }
  // (someone who eats there twice in a day is two meals and one person)
  say(sum.looked >= sum.gazing && sum.looked - sum.gazing <= 0.03 * sum.looked + 1 && sum.looked > 0, `came up on foot for the view: ${sum.looked} meals in the restaurant's books, ${sum.gazing} such people seen at its tables`);
  say(sum.stayed <= sum.sitting && sum.stayed > 0 && sum.sitting - sum.stayed <= 3, `stayed for the sunset: ${sum.stayed} suppers in its books, ${sum.sitting} people seen sitting on (sun down at ${sunsetHour(s.clock.green).toFixed(1)} h)`);
}

// ───────────────────────────── summer ─────────────────────────────
{
  console.log(`mountain ${seed}, summer: a rope course and a coaster in the village, a platform at the top, the rink a meadow`);
  const resort = new Resort(world, density);
  resort.buildStarter();
  const top = resort.lifts.reduce((a, b) => (b.top.y > a.top.y ? b : a));
  const v = world.village;
  const ids: Partial<Record<BuildingKind, number>> = {};
  for (const [kind, x, z] of [['ropes', v.x, v.z], ['coaster', v.x, v.z], ['rink', v.x, v.z], ['kinder', v.x, v.z], ['view', top.top.x, top.top.z]] as [BuildingKind, number, number][]) {
    const p = spot(resort, kind, x, z);
    if (p) ids[kind] = resort.addBuilding(p).id;
    else say(false, `nowhere found for a ${kind}`);
  }
  const s = new Session(resort, seed);
  s.fitFleet();
  for (const l of resort.lifts) if (l.type !== 'drag') resort.setLiftSummer(l.id, true);
  s.clock.day = 25;
  s.news = () => {};
  s.clock.speed = 1;
  const eco = s.economy;
  const perKind = new Map<string, number>();
  let visits = 0;
  let seen = 0;
  let astray = 0;
  let mismatch = '';
  // (the first day is the thaw's: counted from the second)
  let first = true;
  play(s, resort, 4, (w, day) => {
    if (first) {
      first = false;
      return;
    }
    for (const b of resort.buildings) {
      if (b.owner || !SIGHTS[b.kind]) continue;
      const book = eco.visits.get(b.id)?.n ?? 0;
      const at = w.at.get(b.id)?.size ?? 0;
      visits += book;
      seen += at;
      perKind.set(b.kind, (perKind.get(b.kind) ?? 0) + book);
      if (book !== at && !mismatch) mismatch = `day ${day}, ${b.name}: ${book} in the books, ${at} seen there`;
    }
    astray += w.astray;
  });
  say(visits > 0 && !mismatch, mismatch || `three days: ${visits} visits in the books, ${seen} people seen at them (${[...perKind].map(([k, n]) => `${k} ${n}`).join(', ')})`);
  say(astray === 0, `everyone counted at one of them stood at it: ${astray} seen elsewhere`);
  say((perKind.get('rink') ?? 0) === 0 && (perKind.get('kinder') ?? 0) === 0, `out of season, nobody: the rink ${perKind.get('rink') ?? 0}, the snow garden ${perKind.get('kinder') ?? 0}`);
  say((perKind.get('ropes') ?? 0) > 0 || (perKind.get('coaster') ?? 0) > 0, `the rope course and the coaster had walkers: ${perKind.get('ropes') ?? 0} and ${perKind.get('coaster') ?? 0}`);
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
