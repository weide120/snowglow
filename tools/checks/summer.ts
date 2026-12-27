import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, BuildingKind, Resort, Run, SUMMER_FUN } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { GuestState } from '../../src/sim/people';
import { buildNetwork } from '../../src/sim/network';
import { VIEW_FINE } from '../../src/sim/scenery';
import { FERRATA_MIN_RISE, coasterTrack, ferrataRoute, rideLocal, zipAt, zipLine } from '../../src/sim/rides';

// Summer trails, bikes, things to do without skis, and skiers who pull up to decide:
// 1. Winter: by a hut's door and where runs part or meet, some skiers stop at the side, then go on.
//    Nobody is left standing, nobody needs fetching for it.
// 2. A summer trail is laid like a run, climbs or falls, and is walked both ways; one that ends
//    at a view brings walkers out to stand and look; one can branch off another, and one can
//    start in the village with no lift at all.
// 3. A piste turned over to bikes brings people with bikes, who keep to bike trails; walkers
//    keep off them; a rested piste is out of the summer's network.
// 4. None of it is seen by the winter: no trail in the winter network.
// 5. The summer's things to do can be placed where their rules allow, and earn.
// 6. All of it survives a save, and a trail can be undone.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const world = generateWorld(seed);
const forest = scatterWorld(world).forestDensity;
const resort = new Resort(world, forest);
resort.buildStarter();
if (!resort.lifts.length || !resort.runs.length) {
  console.log(`seed ${seed}: the mountain is handed over bare; nothing to check`);
  process.exit(0);
}
const s = new Session(resort, seed);
const p = s.people;
const eco = s.economy;
s.news = (() => {}) as typeof s.news;
const day = (): void => {
  const d = s.clock.day;
  while (s.clock.day === d) s.step(2);
};
const until = (hour: number): void => {
  while (s.clock.hour < hour || s.clock.hour > hour + 0.5) s.step(2);
};
const lift = resort.lifts.find((l) => l.type !== 'drag') ?? resort.lifts[0];
const top = lift.stations[lift.stations.length - 1];

console.log('— winter: pulling up at huts and junctions —');
{
  // a hut beside the longest run, part-way down, so that there is a door to stop at
  const long = resort.runs.slice().sort((a, b) => b.length - a.length)[0];
  let hut = null as ReturnType<Resort['planBuilding']> | null;
  for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    const i = Math.floor(long.count * f);
    const j = Math.min(long.count - 1, i + 1);
    const tx = long.line[j * 3] - long.line[i * 3];
    const tz = long.line[j * 3 + 2] - long.line[i * 3 + 2];
    const tl = Math.hypot(tx, tz) || 1;
    for (const side of [1, -1]) {
      const off = long.width / 2 + 22;
      const plan = resort.planBuilding('hut', long.line[i * 3] - (tz / tl) * off * side, long.line[i * 3 + 2] + (tx / tl) * off * side);
      if (!plan.issues.length) {
        hut = plan;
        break;
      }
    }
    if (hut) break;
  }
  if (hut) resort.addBuilding(hut, { name: 'Jausenstation' });
  s.step(0.01);
  const places = Array.from((p as unknown as { pauseNode: Uint8Array }).pauseNode);
  const doors = places.filter((v) => v === 2).length;
  const forks = places.filter((v) => v === 1).length;
  say(doors + forks > 0, `${doors} places by a hut's door and ${forks} where runs part or meet`);
  day();
  let standing = 0;
  let most = 0;
  let longest = 0;
  const since = new Map<number, number>();
  const d = s.clock.day;
  while (s.clock.day === d) {
    s.step(2);
    if (s.clock.hour < 9.5 || s.clock.hour > 15.5) continue;
    let now = 0;
    for (const g of p.guests) {
      if (g.state === GuestState.Wait && g.lastStop === g.node && places[g.node]) {
        now++;
        since.set(g.id, (since.get(g.id) ?? 0) + 1);
        longest = Math.max(longest, since.get(g.id)!);
      } else since.delete(g.id);
    }
    standing += now;
    most = Math.max(most, now);
  }
  const y = p.history[p.history.length - 1];
  say(most > 0, `through the day at most ${most} stood at such a place at once; ${y.visitors} visitors, mood ${Math.round(y.mood)}`);
  say(y.rescued === 0, `${y.rescued} fetched by the patrol`);
  say(longest < 60, `nobody stood there for long (the longest, ${longest} looks in a row)`);
  void standing;
}

console.log('— summer, as it was —');
s.jumpToSummer();
s.step(0.01);
const before = p.footDemand.reduce((a, b) => a + b, 0);
say(p.net.summer && p.net.bike === null && p.bikeDemand.every((v) => v === 0), `summer network; nothing to ride, nobody with a bike; ${Math.round(before)} walkers would come`);

console.log('— a trail out to a view —');
let trail: Run | null = null;
{
  // from the top station out along the mountain to the finest view within reach
  let best: { plan: ReturnType<Resort['planTrail']>; view: number } | null = null;
  for (let a = 0; a < 24; a++) {
    for (const len of [260, 380, 520, 680]) {
      const ex = top.x + Math.sin((a / 24) * Math.PI * 2) * len;
      const ez = top.z + Math.cos((a / 24) * Math.PI * 2) * len;
      const view = resort.scenery.open01(ex, ez);
      if (view < VIEW_FINE + 0.05) continue;
      const plan = resort.planTrail([top.x + Math.sin((a / 24) * Math.PI * 2) * 30, top.z + Math.cos((a / 24) * Math.PI * 2) * 30, ex, ez]);
      if (plan.issues.length) continue;
      if (!best || view > best.view) best = { plan, view };
    }
  }
  if (!best) console.log('     (no place with a fine view within 700 m of the top station on this mountain)');
  else {
    say(best.plan.notes.some((t) => /view/.test(t)), `planned: ${best.plan.length} m, ${best.plan.difficulty}, € ${best.plan.cost}; "${best.plan.notes.find((t) => /view/.test(t))}"`);
    say(!best.plan.notes.some((t) => /touches nothing/.test(t)), 'it starts by the top station: people can get onto it');
    trail = resort.addTrail(best.plan, { name: 'Aussichtsweg' });
    s.step(0.01);
    const net = p.net;
    const mine = net.edges.filter((e) => e.kind === 'run' && e.run === trail);
    say(mine.some((e) => e.back) && mine.some((e) => !e.back), `it is walked both ways (${mine.length} stretches)`);
    say(mine.some((e) => e.vista > 0), `its end is a view to walk out for (${mine.map((e) => e.vista.toFixed(2)).join(' ')})`);
    say(net.entry[net.runNode(trail, true)] <= 3 && net.ease[net.runNode(trail, true)] <= 3, 'its far end can be reached and left');
    const after = p.footDemand.reduce((a, b) => a + b, 0);
    say(after > before, `more walkers would come: ${Math.round(before)} → ${Math.round(after)}`);
    say(!buildNetwork(resort, false).edges.some((e) => e.run?.trail), 'the winter network knows nothing of it');
  }
}

console.log('— a branch, and a trail up from the village —');
let fromVillage: Run | null = null;
{
  if (trail) {
    const t = trail as Run;
    const m = Math.floor(t.count / 2);
    let done = false;
    for (let a = 0; a < 16 && !done; a++) {
      const ex = t.line[m * 3] + Math.sin((a / 16) * Math.PI * 2) * 220;
      const ez = t.line[m * 3 + 2] + Math.cos((a / 16) * Math.PI * 2) * 220;
      const plan = resort.planTrail([t.line[m * 3], t.line[m * 3 + 2], ex, ez]);
      if (plan.issues.length || resort.linksOf(plan, -1, resort.summerPaths()).length !== 1) continue;
      const branch = resort.addTrail(plan, { name: 'Abzweig' });
      s.step(0.01);
      const links = resort.linksOf(branch, branch.id, resort.summerPaths());
      say(links.length === 1 && links[0].run === t && links[0].kind === 'start', `a trail that starts on ${t.name} is joined to it`);
      const net = p.net;
      say(net.runNode(branch, false) !== net.runNode(t, false) && net.edges.filter((e) => e.run === t && !e.back).length >= 2, `${t.name} is cut into stretches where the branch leaves it`);
      say(net.ease[net.runNode(branch, true)] <= 3, 'the end of the branch can be left again');
      done = true;
    }
    if (!done) console.log('     (found no room for a branch)');
  }
  // out of the village, up the hill
  const v = world.village;
  for (let a = 0; a < 24 && !fromVillage; a++) {
    const ux = Math.sin((a / 24) * Math.PI * 2);
    const uz = Math.cos((a / 24) * Math.PI * 2);
    for (const len of [700, 520]) {
      const sx = v.x + ux * (v.r + 60);
      const sz = v.z + uz * (v.r + 60);
      if (world.heightAt(sx + ux * len, sz + uz * len) - world.heightAt(sx, sz) < 50) continue;
      const plan = resort.planTrail([sx, sz, sx + ux * len * 0.5 - uz * 40, sz + uz * len * 0.5 + ux * 40, sx + ux * len, sz + uz * len]);
      if (plan.issues.length) continue;
      fromVillage = resort.addTrail(plan, { name: 'Dorfweg' });
      break;
    }
  }
  if (!fromVillage) console.log('     (no hillside by the village that takes a trail)');
  else {
    s.step(0.01);
    const net = p.net;
    const far = net.runNode(fromVillage, true);
    say(net.entry[far] <= 3 && isFinite(net.home[1][far]), `${fromVillage.name} climbs ${Math.round(-fromVillage.drop)} m out of the village, and its top can be walked to and back with no lift (home in ${Math.round(net.home[1][far] / 60)} min)`);
    say(fromVillage.cls >= 0 && fromVillage.steep.every((v2, i) => Math.abs(v2 - Math.abs(fromVillage!.along[i])) < 1e-6), `graded by how it climbs, not by any tilt: ${fromVillage.difficulty}`);
  }
}

console.log('— a summer day with trails —');
{
  day();
  let up = 0;
  let down = 0;
  let looking = 0;
  let onBikeTrail = 0;
  const d = s.clock.day;
  while (s.clock.day === d) {
    s.step(2);
    for (const g of p.guests) {
      if (g.state === GuestState.Ski && g.edge?.run?.trail) {
        if (g.edge.back) up++;
        else down++;
        if (g.edge.who === 2) onBikeTrail++;
      }
      if (g.state === GuestState.Wait && g.looked.has(g.node)) looking++;
    }
  }
  const y = p.history[p.history.length - 1];
  say(up > 0 && down > 0, `people were on the trails going both ways (${down} and ${up} looks)`);
  if (trail) say(p.lookedYesterday > 0 && looking > 0, `${p.lookedYesterday} stood at the end of a trail to look at the view`);
  say(y.rescued === 0, `${y.rescued} fetched by the patrol; ${y.visitors} visitors, mood ${Math.round(y.mood)}`);
  say(onBikeTrail === 0 && p.bikersYesterday === 0, 'nobody with a bike: there is nothing to ride');
  say(p.guests.length === 0, `${p.guests.length} left on the mountain overnight`);
}

console.log('— a piste for bikes —');
{
  const piste = resort.runs.slice().sort((a, b) => b.length - a.length)[0];
  const shaping = resort.bikeFitCost(piste);
  resort.setSummerUse(piste.id, 'bike');
  say(shaping >= 500 && resort.bikeFitCost(piste) === 0 && piste.bikeFit === true, `shaping it for bikes costs € ${shaping} once (€ ${Math.round(shaping / piste.length)} a metre), and nothing the second time`);
  s.step(0.01);
  let net = p.net;
  const riders = Math.round(p.bikeDemand.reduce((a, b) => a + b, 0));
  say(net.bike !== null && riders > 0, `${piste.name} (${(piste.length / 1000).toFixed(1)} km) as a bike trail: ${riders} would come with a bike (${p.bikeDemand.map((v) => Math.round(v)).join(' ')})`);
  say(net.edges.filter((e) => e.run === piste).every((e) => e.who === 2), 'its stretches are for bikes only');
  day();
  let wrong = 0;
  let riding = 0;
  let fast = 0;
  const d = s.clock.day;
  while (s.clock.day === d) {
    s.step(2);
    for (const g of p.guests) {
      if (g.state !== GuestState.Ski || !g.edge) continue;
      if (g.bike ? g.edge.who !== 2 : g.edge.who === 2) wrong++;
      if (g.bike) {
        riding++;
        if (g.speed > 5) fast++;
      }
    }
  }
  const y = p.history[p.history.length - 1];
  const book = eco.days[eco.days.length - 1];
  say(p.bikersYesterday > 0 && riding > 0, `${p.bikersYesterday} came with a bike; seen riding ${riding} times, ${fast} of them at over 5 m/s`);
  say(wrong === 0, `${wrong} times a walker on a bike trail or a bike on a footpath`);
  say((book.inc.bike ?? 0) > 0, `bike passes and hire brought € ${Math.round(book.inc.bike ?? 0)} (summer tickets € ${Math.round(book.inc.summer ?? 0)})`);
  {
    const keep = book.cost.trails ?? 0;
    const days = shaping / Math.max(1, (book.inc.bike ?? 0) - keep);
    say(keep > 0 && keep < (book.inc.bike ?? 0) && days > 3 && days < 60, `keeping the trails costs € ${Math.round(keep)} that day; the shaping is earned back in about ${Math.round(days)} such days`);
  }
  say(y.rescued === 0 && p.guests.length === 0, `${y.rescued} fetched; ${p.guests.length} left on the mountain overnight`);
  // both, and rested
  resort.setSummerUse(piste.id, 'both');
  s.step(0.01);
  net = p.net;
  const mine = net.edges.filter((e) => e.run === piste);
  say(mine.some((e) => e.who & 1) && mine.some((e) => e.who === 2), 'for walkers and bikes: a stretch for each');
  resort.setSummerUse(piste.id, 'rest');
  s.step(0.01);
  net = p.net;
  say(!net.edges.some((e) => e.run === piste), 'rested: nobody is sent down it in summer');
  say(buildNetwork(resort, false).edges.some((e) => e.run === piste), 'and it is a piste again in winter');
  resort.setSummerUse(piste.id, 'bike');
}

console.log('— things to do without skis —');
{
  const lake = world.lake;
  const tryAt = (kind: BuildingKind, x: number, z: number): boolean => {
    for (const turn of [undefined, 0, 1.57, 3.14, 4.71] as (number | undefined)[]) {
      const plan = resort.planBuilding(kind, x, z, turn);
      if (plan.issues.length) continue;
      resort.addBuilding(plan);
      return true;
    }
    return false;
  };
  const found: string[] = [];
  const missing: string[] = [];
  for (const kind of SUMMER_FUN) {
    let ok = false;
    const spots: [number, number][] = [];
    if (kind === 'lido') {
      for (let a = 0; a < 48; a++) for (const f of [1.0, 1.08, 1.16, 1.24, 0.92]) spots.push([lake.x + Math.cos((a / 48) * Math.PI * 2) * lake.rx * f, lake.z + Math.sin((a / 48) * Math.PI * 2) * lake.rz * f]);
    } else if (kind === 'launch') {
      for (let a = 0; a < 16; a++) for (const d of [60, 110, 170, 240]) spots.push([top.x + Math.sin((a / 16) * Math.PI * 2) * d, top.z + Math.cos((a / 16) * Math.PI * 2) * d]);
    } else {
      const v = world.village;
      for (let a = 0; a < 24; a++) for (const d of [v.r + 80, v.r + 200, v.r + 380, v.r + 600]) spots.push([v.x + Math.sin((a / 24) * Math.PI * 2) * d, v.z + Math.cos((a / 24) * Math.PI * 2) * d]);
      for (let a = 0; a < 16; a++) for (const d of [70, 140, 220]) spots.push([top.x + Math.sin((a / 16) * Math.PI * 2) * d, top.z + Math.cos((a / 16) * Math.PI * 2) * d]);
    }
    for (const [x, z] of spots) {
      if (tryAt(kind, x, z)) {
        ok = true;
        break;
      }
    }
    (ok ? found : missing).push(BUILDING_TYPES[kind].name);
  }
  say(found.length >= 3, `placed: ${found.join(', ')}${missing.length ? `; no place found for: ${missing.join(', ')}` : ''}`);
  // the rail of the coaster: out of the station, up the hill, back down and home, on the ground all the way
  const coaster = resort.buildings.find((b) => b.kind === 'coaster');
  if (coaster) {
    const t = coasterTrack(world, coaster);
    const n = t.count;
    let under = 0;
    let jump = 0;
    let kink = 0;
    for (let i = 0; i < n; i++) {
      const x = t.line[i * 3];
      const z = t.line[i * 3 + 2];
      // (within the station's own levelled ground the rail lies at platform height)
      if (Math.hypot(x - coaster.x, z - coaster.z) > 30 && t.line[i * 3 + 1] < world.heightAt(x, z) + 0.2) under++;
      if (i > 0) {
        const d = Math.hypot(x - t.line[i * 3 - 3], z - t.line[i * 3 - 1]);
        if (d > 4) jump++;
        if (i > 1) {
          const ax = t.line[i * 3 - 3] - t.line[i * 3 - 6];
          const az = t.line[i * 3 - 1] - t.line[i * 3 - 4];
          const bx = x - t.line[i * 3 - 3];
          const bz = z - t.line[i * 3 - 1];
          if ((ax * bx + az * bz) / ((Math.hypot(ax, az) || 1) * (Math.hypot(bx, bz) || 1)) < 0.5) kink++;
        }
      }
    }
    const home = Math.hypot(t.line[0] - t.line[(n - 1) * 3], t.line[2] - t.line[(n - 1) * 3 + 2]);
    const rise = t.line[t.top * 3 + 1] - coaster.y;
    say(home < 14 && jump === 0 && kink === 0, `the coaster's rail: ${Math.round(t.length)} m round, ${Math.round(t.reach)} m up the hill, back to the platform ${home.toFixed(1)} m from where it left; ${kink} kinks`);
    say(under === 0 && rise > 3 && t.top > 4 && t.top < n * 0.7, `it climbs ${rise.toFixed(0)} m to its top, ${Math.round((t.top / n) * 100)} % of the way round, and is nowhere under the ground`);
    // nothing may be put on it, and no piste across it
    const mid = Math.floor(t.top / 2);
    const mx = t.line[mid * 3];
    const mz = t.line[mid * 3 + 2];
    say(resort.planBuilding('kiosk', mx, mz).issues.some((q) => /rail/.test(q)), 'a kiosk on the rail is refused');
    const tx = t.line[(mid + 1) * 3] - mx;
    const tz = t.line[(mid + 1) * 3 + 2] - mz;
    const tl = Math.hypot(tx, tz) || 1;
    const across = resort.planRun([mx - (tz / tl) * 70, mz + (tx / tl) * 70, mx + (tz / tl) * 70, mz - (tx / tl) * 70], 30);
    say(across.issues.some((q) => /rail/.test(q)), 'a piste across the rail is refused');
    say(!resort.planTrail([mx - (tz / tl) * 70, mz + (tx / tl) * 70, mx + (tz / tl) * 70, mz - (tx / tl) * 70]).issues.some((q) => /rail/.test(q)), 'a footpath may cross it');
  }
  // the wire of the zip line: from the tower to a landing lower down, clear of the ground
  const zip = resort.buildings.find((b) => b.kind === 'zip');
  if (zip) {
    const l = zipLine(world, zip);
    let low = Infinity;
    for (let k = 1; k < 40; k++) {
      const q = zipAt(l, k / 40);
      low = Math.min(low, q[1] - world.heightAt(q[0], q[2]));
    }
    say(l.ay - l.ey > 25 && l.length >= 110 && low > 3, `the zip wire: ${Math.round(l.length)} m out, ${Math.round(l.ay - l.ey)} m down, never less than ${low.toFixed(1)} m over the ground`);
    say(!resort.runAt(l.ex, l.ez) && !resort.buildingAt(l.ex, l.ez), 'it lands clear of the pistes and the buildings');
    say(resort.planBuilding('kiosk', l.ex + 2, l.ez + 2).issues.some((q) => /wire/.test(q)), 'a kiosk where it comes down is refused');
    // a wire across the coaster's rail has to hang well over it: try towers all round the rail
    if (coaster) {
      const t = coasterTrack(world, coaster);
      let crossing = 0;
      let refused = 0;
      let lowest = Infinity;
      for (let ring = 40; ring <= 240; ring += 50) {
        for (let a = 0; a < 12; a++) {
          for (let r = 0; r < 8; r++) {
            const plan = resort.planBuilding('zip', coaster.x + Math.cos((a / 12) * Math.PI * 2) * ring, coaster.z + Math.sin((a / 12) * Math.PI * 2) * ring, (r * Math.PI) / 4, zip.id);
            const w = zipLine(world, plan);
            const dx = w.ex - w.ax;
            const dz = w.ez - w.az;
            let over = Infinity;
            for (let i = 0; i < t.count; i++) {
              const u = ((t.line[i * 3] - w.ax) * dx + (t.line[i * 3 + 2] - w.az) * dz) / (dx * dx + dz * dz || 1);
              if (u <= 0 || u >= 1 || Math.hypot(w.ax + dx * u - t.line[i * 3], w.az + dz * u - t.line[i * 3 + 2]) > 3) continue;
              over = Math.min(over, zipAt(w, u)[1] - t.line[i * 3 + 1]);
            }
            if (over === Infinity) continue;
            crossing++;
            if (plan.issues.length) refused++;
            else lowest = Math.min(lowest, over);
          }
        }
      }
      say(lowest >= 7, `of ${crossing} towers whose wire would cross the coaster's rail, ${refused} are refused${lowest < Infinity ? `; the lowest wire allowed over it hangs ${lowest.toFixed(1)} m above the rail` : ''}`);
    }
  }
  // the beach: on the shore, its jetty in the lake, and the lake not filled in under it
  const lido = resort.buildings.find((b) => b.kind === 'lido');
  if (lido) {
    const at = (lz: number): number => {
      const [x, z] = rideLocal(lido, 0, lz);
      return world.heightAt(x, z) - lake.level;
    };
    say(at(0) > 0.3 && at(-6) > 0.3 && at(11) < 0 && at(15) < 0, `the beach stands on the shore (${at(0).toFixed(1)} m over the water) and its jetty in the lake (${(-at(11)).toFixed(1)} m of water under it, ${(-at(15)).toFixed(1)} m at its end)`);
    const again = resort.planBuilding('lido', lido.x, lido.z, lido.rot, lido.id, false, true);
    say(Math.hypot(again.x - lido.x, again.z - lido.z) < 0.01 && Math.abs(again.y - lido.y) < 0.01, 'planned again where it stands (as a saved game does), it stays where it is');
    // pointed at from further back, it is drawn up to the same shore
    const back = rideLocal(lido, 0, -24);
    const drawn = resort.planBuilding('lido', back[0], back[1], undefined, lido.id);
    say(Math.hypot(drawn.x - lido.x, drawn.z - lido.z) < 12, `pointed at 24 m back from the shore, it is drawn up to the water (${Math.hypot(drawn.x - lido.x, drawn.z - lido.z).toFixed(1)} m from the first)`);
  }
  // the iron way: it wants a rock face, and a path to its foot; its route goes up the rock itself
  {
    const halfW = world.size / 2;
    let made: { rise: number; length: number; wall: number; steps: number; off: number } | null = null;
    let faces = 0;
    search: for (let z = -halfW + 300; z < halfW - 300; z += 90) {
      for (let x = -halfW + 300; x < halfW - 300; x += 90) {
        const plan = resort.planBuilding('ferrata', x, z);
        if (plan.issues.length !== 1 || !/Nobody could get/.test(plan.issues[0])) continue;
        faces++;
        // a path to it from a little way off
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
          const t = resort.planTrail([x + dx * 25, z + dz * 25, x + dx * 110, z + dz * 110]);
          if (t.issues.length) continue;
          const trail = resort.addTrail(t, { record: false });
          const again = resort.planBuilding('ferrata', x, z);
          if (again.issues.length) {
            resort.removeTrail(trail.id, false);
            continue;
          }
          const b = resort.addBuilding(again);
          const r = ferrataRoute(world, b);
          let off = 0;
          let steps = 0;
          for (let i = 0; i < r.count; i++) {
            off = Math.max(off, Math.abs(r.line[i * 3 + 1] - world.heightAt(r.line[i * 3], r.line[i * 3 + 2])));
            if (i > 0 && r.line[i * 3 + 1] - r.line[i * 3 - 2] > 1.1 * Math.hypot(r.line[i * 3] - r.line[i * 3 - 3], r.line[i * 3 + 2] - r.line[i * 3 - 1])) steps++;
          }
          made = { rise: r.rise, length: r.length, wall: r.wall, steps, off };
          break search;
        }
      }
    }
    if (made) say(made.rise >= FERRATA_MIN_RISE && made.off < 0.05 && made.wall >= 0.8, `a via ferrata under a rock face of ${Math.round(made.wall * 100)} %, with a path to its foot: the route goes ${Math.round(made.rise)} m up the rock on ${Math.round(made.length)} m of wire, ${made.steps} stretches of it on iron steps`);
    else console.log(`     (no rock face on this mountain takes a via ferrata: ${faces} places had the rock but no way to lay a path to them)`);
  }
  // where the rules say no
  const v = world.village;
  say(resort.planBuilding('lido', top.x + 40, top.z + 40).issues.some((t) => /water/.test(t)), 'a beach on the mountain is refused: it belongs on the shore');
  say(resort.planBuilding('launch', v.x + v.r + 90, v.z).issues.length > 0, 'a launch in the valley is refused');
  s.step(0.01);
  const withFun = p.footDemand.reduce((a, b) => a + b, 0);
  let earned = 0;
  let came = 0;
  for (let k = 0; k < 3; k++) {
    day();
    for (const b of resort.buildings) {
      if (!SUMMER_FUN.includes(b.kind)) continue;
      const got = eco.visits.get(b.id);
      if (got) {
        came += got.n;
        earned += got.income;
      }
    }
  }
  say(came > 0, `over three summer days ${came} came to them and paid € ${Math.round(earned)}; ${Math.round(withFun)} walkers a day would come now`);
  // winter: the summer-only ones stand shut
  const life = eco.villageLife(true);
  const lifeSummer = eco.villageLife(false);
  say(lifeSummer > life, `they keep the beds fuller in summer than in winter (+${Math.round(lifeSummer * 100)} % against +${Math.round(life * 100)} %)`);
}

console.log('— kept in a save; undone —');
{
  const data = JSON.parse(JSON.stringify({ ...resort.serialize(), game: s.serialize() }));
  const w2 = generateWorld(seed);
  const r2 = new Resort(w2, scatterWorld(w2).forestDensity);
  r2.restore(data);
  const same = r2.trails.length === resort.trails.length && r2.trails.every((t, i) => t.name === resort.trails[i].name && t.id === resort.trails[i].id && Math.abs(t.length - resort.trails[i].length) < 0.5 && t.summerUse === resort.trails[i].summerUse);
  say(same, `${r2.trails.length} trails loaded as they were saved`);
  say(r2.runs.every((r, i) => r.summerUse === resort.runs[i].summerUse) && r2.runs.some((r) => r.summerUse === 'bike'), 'and what each piste is for in summer');
  say(r2.buildings.filter((b) => SUMMER_FUN.includes(b.kind)).length === resort.buildings.filter((b) => SUMMER_FUN.includes(b.kind)).length, 'and the things to do');
  // a save from before there were trails
  const old = JSON.parse(JSON.stringify(data));
  delete old.trails;
  for (const r of old.runs) delete r.summer;
  const w3 = generateWorld(seed);
  const r3 = new Resort(w3, scatterWorld(w3).forestDensity);
  r3.restore(old);
  say(r3.trails.length === 0 && r3.runs.every((r) => r.summerUse === 'walk'), 'an older save loads with no trails and every piste a footpath');
  // undo
  const n = resort.trails.length;
  const plan = resort.planTrail([top.x - 40, top.z + 30, top.x - 200, top.z + 160]);
  if (!plan.issues.length) {
    resort.addTrail(plan);
    const label = resort.undo();
    say(resort.trails.length === n && /Build/.test(label ?? ''), `undo takes a new trail away again ("${label}")`);
  }
  if (resort.trails.length) {
    const t = resort.trails[resort.trails.length - 1];
    resort.removeTrail(t.id);
    const gone = resort.trails.length === n - 1;
    resort.undo();
    say(gone && resort.trails.length === n, 'and brings back one that was removed');
  }
}

console.log(failed ? `${failed} FAILED` : 'all held');
process.exit(failed ? 1 : 0);
