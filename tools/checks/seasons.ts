import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { LiftPlan, PATH_CLEAR, Resort, ResortSave, Run, RunPlan, SKI_FROM, SKI_UNTIL, SNOW_MIN } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { BIKE, FEET, SKI } from '../../src/sim/network';
import { GuestState, POSE } from '../../src/sim/people';
import { skiersByDate, walkersByDate } from '../../src/sim/management';

// Nobody declares a season. Each run is skied or walked by the snow that lies on it, or by the
// owner's word; a lift on Automatic stands by on a day when nobody could use it; skiers and
// people on foot are on the mountain together.
//  1. Deep winter: every run is skied, every lift runs.
//  2. Snow only high up (the valley bare, a metre above the first lift's top): the runs above
//     are skied, the runs below are paths, the lift from the village carries both kinds, the
//     nursery drag stands by. Skiers and walkers both come, and nobody is fetched.
//  3. The snow line climbs up the upper runs: bare at the bottom, they are roped off, and the lift
//     to them stands by. "Ski run" by hand on one of them: nothing is roped off, the snow is
//     skied, and the bare part is walked with the skis carried.
//  4. Deep snow everywhere again. "Path" by hand on a run: nobody skis it, a track is rolled at
//     a cost, and those who come on foot walk it.
//  5. A trail under snow rests; kept open in snow it is walked and costs; shut, it costs nothing.
//  6. A lift on Open runs though nobody could use it; on Automatic it stands by.
//  7. A run opens for skiing only when all of it has the snow, edge to edge; once open it stays a
//     ski run until less than a quarter of it has; and nothing bare is walked across.
//  8. All of it survives a save.
//  9. How many think of coming, by the date.
// 10. In which months the cannons may make snow; floodlights only on a run that is skied; an old
//     save's half-year accounts joined into years.
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const note = (text: string): void => console.log(`     ${text}`);

const resort = new Resort(world, density);
resort.buildStarter();
if (!resort.lifts.length || !resort.runs.length) {
  console.log(`seed ${seed}: the mountain is handed over bare; nothing to check`);
  process.exit(0);
}
const s = new Session(resort, seed);
s.fitFleet();
s.clock.speed = 1;
const news: string[] = [];
s.news = ((t: string) => news.push(t)) as typeof s.news;
const p = s.people;
const eco = s.economy;
const w = s.weather as unknown as { depth: Float32Array };
const altOf = (band: number): number => 800 + band * 100;

// ── an upper stage: a chairlift on from the top of the first lift, and runs back down to it ──
const first = resort.lifts.slice().sort((a, b) => b.length - a.length)[0];
const lowRuns = resort.runs.slice();
const runsFor = (base: { x: number; z: number }, top: { x: number; z: number }): RunPlan[] => {
  const len = Math.hypot(top.x - base.x, top.z - base.z);
  const nx = -(top.z - base.z) / len;
  const nz = (top.x - base.x) / len;
  const all: { rp: RunPlan; bend: number }[] = [];
  for (const bend of [120, -120, 220, -220, 340, -340, 480, -480]) {
    const sg = Math.sign(bend);
    const pts = [top.x + nx * 40 * sg, top.z + nz * 40 * sg, top.x * 0.7 + base.x * 0.3 + nx * bend, top.z * 0.7 + base.z * 0.3 + nz * bend, top.x * 0.35 + base.x * 0.65 + nx * bend, top.z * 0.35 + base.z * 0.65 + nz * bend, base.x + nx * 45 * sg, base.z + nz * 45 * sg];
    const rp = resort.planRun(pts, 36);
    if (!rp.issues.length) all.push({ rp, bend });
  }
  all.sort((a, b) => a.rp.cls - b.rp.cls || b.rp.length - a.rp.length);
  const out: RunPlan[] = [];
  const bends: number[] = [];
  for (const c of all) {
    if (out.length >= 2) break;
    if (bends.some((x) => Math.sign(x) === Math.sign(c.bend) && Math.abs(x - c.bend) < 200)) continue;
    out.push(c.rp);
    bends.push(c.bend);
  }
  return out;
};
let pick: { lift: LiftPlan; runs: RunPlan[]; rise: number } | null = null;
{
  const ux = (first.top.x - first.base.x) / first.length;
  const uz = (first.top.z - first.base.z) / first.length;
  for (const len of [1000, 800, 1200, 1400, 650]) {
    for (const turn of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1, 1.4, -1.4]) {
      const c = Math.cos(turn);
      const sn = Math.sin(turn);
      const dx = ux * c - uz * sn;
      const dz = ux * sn + uz * c;
      for (const side of [50, -50]) {
        const bx = first.top.x - uz * side + dx * 30;
        const bz = first.top.z + ux * side + dz * 30;
        const tx = bx + dx * len;
        const tz = bz + dz * len;
        const rise = world.heightAt(tx, tz) - world.heightAt(bx, bz);
        if (rise < 200 || rise / len > 0.4) continue;
        const lp = resort.planLift('chair4', [{ x: bx, z: bz }, { x: tx, z: tz }]);
        if (lp.issues.length) continue;
        const runs = runsFor({ x: bx, z: bz }, { x: tx, z: tz });
        if (!runs.length) continue;
        const score = (r: RunPlan[]) => r.reduce((t, x) => t + (x.cls <= 2 ? 3 - Math.abs(x.cls - 1.5) : 0.5) * x.length, 0);
        if (!pick || score(runs) > score(pick.runs)) pick = { lift: lp, runs, rise };
      }
    }
  }
}
if (!pick) {
  console.log(`seed ${seed}: no line found for a lift above the first one; nothing to check`);
  process.exit(0);
}
const upper = resort.addLift(pick.lift, { name: 'Oberbahn' });
const highRuns: Run[] = [];
for (const rp of pick.runs) {
  const again = resort.planRun(rp.points, 36);
  if (!again.issues.length) highRuns.push(resort.addRun(again));
}
const drag = resort.lifts.find((l) => l.type === 'drag' || l.type === 'carpet');
const bottomOf = (r: Run): number => r.line[(r.count - 1) * 3 + 1];
note(`mountain ${seed}: ${first.name} ${Math.round(first.base.y)} → ${Math.round(first.top.y)} m, ${upper.name} on to ${Math.round(upper.top.y)} m with ${highRuns.length} run${highRuns.length === 1 ? '' : 's'} back down (${highRuns.map((r) => `${r.name} ${Math.round(r.line[1])} → ${Math.round(bottomOf(r))} m`).join(', ')})`);

/**
 * The snow as the check wants it: nothing below `line` metres, `cm` above it, to the metre. The
 * weather goes on behind it; what the mountain is asked is this, until the line is taken away.
 */
const weatherDepth = s.weather.depthAt.bind(s.weather);
const setSnow = (line: number | null, cm = 100): void => {
  (s.weather as unknown as { depthAt(alt: number): number }).depthAt = line === null ? weatherDepth : (alt: number) => (alt < line ? 0 : cm);
};
const playTo = (day: number, hour: number): void => {
  while (s.clock.day < day || (s.clock.day === day && s.clock.hour < hour)) s.step(2);
};
const kinds = (): { ski: number; foot: number; bike: number } => {
  const k = { ski: 0, foot: 0, bike: 0 };
  for (const g of p.guests) {
    if (g.kind === SKI) k.ski++;
    else if (g.kind === FEET) k.foot++;
    else if (g.kind === BIKE) k.bike++;
  }
  return k;
};
const names = (rs: Run[]): string => rs.map((r) => `${r.name} ${r.use}`).join(', ');
const thought = (code: string): number => p.topThoughts(40).filter((t) => t.code === code).reduce((a, t) => a + t.count, 0);

console.log('— 1. deep winter —');
{
  playTo(2, 12);
  say(resort.runs.every((r) => r.use === 'ski'), `every run is skied (${names(resort.runs)})`);
  say(resort.lifts.every((l) => !l.idle && l.status === 'running'), `every lift runs (${resort.lifts.map((l) => `${l.name} ${l.status}`).join(', ')})`);
  const k = kinds();
  say(k.ski > 50 && k.foot === 0, `${k.ski} skiers on the mountain at noon and ${k.foot} people on foot: there is no path open for them`);
  say(resort.summer === false && resort.skiing && !resort.walking, 'something is skied, nothing is walked');
}

console.log('— 2. snow only high up —');
{
  // the line: under the top of the first lift, where the upper stage begins, and as far under it
  // as it takes for the upper runs to lie under snow from edge to edge (a run opens with no less)
  const wholeAt = (at: number): boolean =>
    highRuns.every((r) => {
      for (let i = 0; i < r.count; i++) if (resort.runDepth(r, i, (x, z) => resort.snow.depthAt({ depthAt: (alt: number) => (alt < at ? 0 : 100) } as never, x, z)) < SNOW_MIN) return false;
      return true;
    });
  let line = Math.round(first.top.y - 6);
  while (!wholeAt(line) && line > first.top.y - 120) line -= 8;
  playTo(2, 23);
  setSnow(line);
  news.length = 0;
  playTo(3, 7.3);
  note(`bare below ${line} m, a metre above it; at seven the news said: ${news.filter((t) => /ski|path|snow/i.test(t)).join(' | ') || '(nothing)'}`);
  const low = lowRuns.filter((r) => r.line[1] < line + 40);
  say(highRuns.every((r) => r.use === 'ski'), `the runs above are skied (${highRuns.map((r) => `${r.name} ${r.use}, ${Math.round(r.cover * 100)}% has the snow`).join('; ')})`);
  say(low.length > 0 && low.every((r) => r.use === 'path'), `the runs below are paths (${low.map((r) => `${r.name} ${r.use}, ${Math.round(r.white * 100)}% white`).join('; ')})`);
  say(!first.idle && first.status === 'running', `${first.name}, from the village, runs: it is the way up to the snow, and it carries people on foot`);
  say(!upper.idle && upper.status === 'running', `${upper.name} runs`);
  if (drag) say(drag.idle && drag.status === 'closed', `${drag.name}, on the nursery slope, stands by: nothing it serves is skied (status ${drag.status})`);
  say(resort.skiing && resort.walking && !resort.summer, 'something is skied and something is walked at once');
  const cash0 = eco.cash;
  let peakSki = 0;
  let peakFoot = 0;
  let onHigh = 0;
  let onLowSkiing = 0;
  while (s.clock.day === 3 && s.clock.hour < 16.2) {
    s.step(2);
    const k = kinds();
    peakSki = Math.max(peakSki, k.ski);
    peakFoot = Math.max(peakFoot, k.foot);
  }
  for (const r of highRuns) onHigh += p.runToday.get(r.id) ?? 0;
  for (const g of p.guests) if (g.kind === SKI && g.edge?.kind === 'run' && low.includes(g.edge.run!) && g.edge.who === SKI) onLowSkiing++;
  say(peakSki > 30, `skiers come: up to ${peakSki} on the mountain, ${onHigh} descents of the upper runs`);
  say(peakFoot > 3, `and people on foot beside them: up to ${peakFoot} (in winter ${Math.round(walkersByDate(3) * 100)}% of a summer's walkers think of it)`);
  say(onLowSkiing === 0, `nobody skis a run that is a path (${onLowSkiing})`);
  const lr = p.lifts.get(first.id)!;
  say(lr.downToday > 0, `${lr.downToday} of ${first.name}'s ${lr.ridesToday} rides were down: the way home from the snow when the valley is bare`);
  if (drag) say((p.lifts.get(drag.id)?.ridesToday ?? 0) === 0, `${drag.name} carried nobody and cost nothing`);
  playTo(3, 19);
  say(p.today.rescued === 0, `${p.today.rescued} fetched by the patrol; ${p.guests.length} still out at seven in the evening`);
  note(`the day: ${p.today.visitors} visitors, ${p.today.skiers ?? 0} of them to ski; cash ${Math.round(eco.cash - cash0)} over the day so far`);
  const carried = thought('carry');
  note(`${carried} said they walked a bare run with their skis on their shoulder`);
}

console.log('— 3. the snow line climbs: a run kept open as a ski run, whatever lies on it —');
{
  const run = highRuns[0];
  // bare over the lowest quarter of the first of the upper runs
  const line = Math.round(run.line[Math.floor(run.count * 0.75) * 3 + 1]);
  setSnow(line);
  news.length = 0;
  playTo(4, 8.9);
  note(`bare below ${line} m; the news: ${news.filter((t) => /snow|rope|closed|ski/i.test(t)).join(' | ') || '(nothing)'}`);
  say(highRuns.every((r) => r.use === 'ski' && r.shutLength > 0), `the upper runs still have the snow to be ski runs, but their feet are bare and roped off (${highRuns.map((r) => `${r.name}: ${Math.round(r.cover * 100)}% has the snow, ${Math.round(r.shutLength)} m of ${Math.round(r.length)} m shut`).join('; ')})`);
  say(upper.idle && upper.status === 'closed', `${upper.name} stands by: what it leads to is roped off (${upper.status})`);
  say(kinds().ski === 0, `no skiers on the mountain at nine (${kinds().ski}); ${kinds().foot} people on foot`);
  resort.setRunRule(run.id, 'ski');
  playTo(4, 9.2);
  say(run.use === 'ski' && run.rule === 'ski' && run.shutLength === 0, `${run.name} set to "Ski run" at nine: nothing on it is roped off (${Math.round(run.shutLength)} m)`);
  say(run.walked > 60 && run.walked < run.length * 0.45, `${Math.round(run.walked)} m of its ${Math.round(run.length)} m are bare, and walked`);
  say(!upper.idle && upper.status === 'running', `${upper.name} starts (${upper.status})`);
  let walkingSkiers = 0;
  let skiingSkiers = 0;
  while (s.clock.day === 4 && s.clock.hour < 15) {
    s.step(2);
    for (const g of p.guests) {
      if (g.kind !== SKI || g.edge?.kind !== 'run' || g.edge.run !== run || g.state !== GuestState.Ski) continue;
      if (g.pose === POSE.walk) walkingSkiers++;
      else skiingSkiers++;
    }
  }
  const n = p.runToday.get(run.id) ?? 0;
  say(n > 20, `${n} came down it by three o'clock`);
  {
    const laps: Record<number, number> = {};
    for (const g of p.guests) if (g.kind === SKI) laps[g.runs] = (laps[g.runs] ?? 0) + 1;
    note(`descents so far of the skiers out at three: ${Object.entries(laps).map(([k, v]) => `${v} with ${k}`).join(', ')}; said most: ${p.topThoughts(5).map((t) => `${t.count} "${t.text}"`).join(' · ')}`);
  }
  say(skiingSkiers > 0 && walkingSkiers > 0, `on it they ski where the snow lies and walk where it does not (seen skiing ${skiingSkiers} times, walking ${walkingSkiers} times)`);
  const carried = thought('carry');
  say(carried > 0, `${carried} said they carried their skis down a bare stretch`);
  playTo(4, 19);
  say(p.today.rescued === 0, `${p.today.rescued} fetched by the patrol that day; ${p.today.skiers ?? 0} of the day's ${p.today.visitors} visitors came to ski`);
  resort.setRunRule(run.id, 'auto');
  // (deep snow everywhere for what follows: the winter path is then the one thing open to people on foot)
  setSnow(0);
}

console.log('— 4. a run kept as a path under the snow —');
let winterPath: Run | null = null;
{
  const run = highRuns[0];
  winterPath = run;
  playTo(5, 7.3);
  const before = resort.winterPathCost();
  resort.setRunRule(run.id, 'path');
  playTo(5, 7.5);
  say(run.use === 'path', `${run.name} is a path by the owner's word, with ${Math.round(run.white * 100)}% of it white`);
  const cost = resort.winterPathCost();
  say(before === 0 && cost > 0, `a track is rolled along it: € ${cost.toFixed(0)} a day (${Math.round(run.length)} m)`);
  let skiing = 0;
  let walking = 0;
  while (s.clock.day === 5 && s.clock.hour < 15) {
    s.step(2);
    for (const g of p.guests) {
      if (g.edge?.kind !== 'run' || g.edge.run !== run) continue;
      if (g.kind === SKI && g.edge.who === SKI) skiing++;
      else if (g.kind === FEET) walking++;
    }
  }
  say(skiing === 0, 'nobody skis it');
  say(walking > 0, `people walk it in the snow (seen on it ${walking} times through the day)`);
  note(`on foot that day: ${(p.today.visitors ?? 0) - (p.today.skiers ?? 0)} of ${p.today.visitors} visitors; ${Math.round(p.footDemand.reduce((a, b) => a + b, 0))} would think of it, times ${p.walkPull.toFixed(2)} for the date, the price and the weather; lifts that carry them: ${resort.lifts.filter((l) => l.summer && l.status === 'running').map((l) => l.name).join(', ') || 'none'}`);
  if (highRuns.length < 2) note('(the upper lift has only this one run, so nothing is skied up there today)');
}

console.log('— 5. a trail under the snow —');
{
  // from the upper lift's top along the hillside
  let trail: Run | null = null;
  const ux = (upper.top.x - upper.base.x) / upper.length;
  const uz = (upper.top.z - upper.base.z) / upper.length;
  for (const side of [1, -1]) {
    for (const far of [260, 200, 340, 150]) {
      const a = { x: upper.top.x - uz * 14 * side, z: upper.top.z + ux * 14 * side };
      const b = { x: upper.top.x - uz * far * side - ux * 40, z: upper.top.z + ux * far * side - uz * 40 };
      const plan = resort.planTrail([a.x, a.z, (a.x + b.x) / 2, (a.z + b.z) / 2, b.x, b.z]);
      if (plan.issues.length) continue;
      trail = resort.addTrail(plan, { name: 'Höhenweg' });
      break;
    }
    if (trail) break;
  }
  if (!trail) note('(no room for a trail by the upper station on this mountain: skipped)');
  else {
    playTo(6, 7.3);
    say(trail.use === 'none', `${trail.name}, ${Math.round(trail.length)} m at ${Math.round(trail.line[1])} m, rests under the snow (${Math.round(trail.white * 100)}% of it white)`);
    const c0 = resort.winterPathCost();
    resort.setRunRule(trail.id, 'path');
    playTo(6, 9);
    say(trail.use === 'path', 'kept open in snow, it is open the same morning');
    const c1 = resort.winterPathCost();
    say(c1 > c0, `and its track costs € ${(c1 - c0).toFixed(0)} a day`);
    let seen = 0;
    while (s.clock.day === 6 && s.clock.hour < 15) {
        s.step(2);
      for (const g of p.guests) if (g.edge?.kind === 'run' && g.edge.run === trail) seen++;
    }
    say(seen > 0, `people walk it (seen on it ${seen} times)`);
    resort.setRunClosed(trail.id, true);
    say(resort.winterPathCost() < c1 - 1, `shut by hand, it costs nothing (€ ${resort.winterPathCost().toFixed(0)} a day left for the other path)`);
    resort.setRunRule(trail.id, 'ski');
    say(trail.rule === 'path', 'a trail cannot be made a ski run');
    resort.setRunClosed(trail.id, false);
  }
}

console.log('— 6. a lift nobody could use —');
if (drag) {
  // the valley bare again, snow from the first lift's top up: the nursery drag has nothing to serve
  setSnow(Math.round(first.top.y - 6));
  playTo(7, 10);
  say(drag.mode === 'auto' && drag.idle && drag.status === 'closed', `${drag.name} on Automatic stands by (${drag.status})`);
  resort.setLiftMode(drag.id, 'open');
  playTo(7, 11);
  say(drag.status === 'running', `set to Open it runs all the same (${drag.status})`);
  resort.setLiftMode(drag.id, 'auto');
  playTo(7, 12);
  say(drag.status === 'closed', `back on Automatic it stands by again (${drag.status})`);
  // snow in the valley: it starts by itself
  setSnow(0);
  if (winterPath) resort.setRunRule(winterPath.id, 'auto');
  news.length = 0;
  playTo(8, 9);
  say(!drag.idle && drag.status === 'running', `the morning snow lies in the valley again it starts by itself (${drag.status}); every run is skied: ${resort.runs.every((r) => r.use === 'ski')}`);
  note(`the news: ${news.filter((t) => /ski run|path/i.test(t)).join(' | ') || '(nothing)'}`);
} else note('(no drag lift on this mountain: skipped)');

console.log('— 7. all of it under snow to open; then it holds on —');
{
  const run = lowRuns.slice().sort((a, b) => b.length - a.length)[0];
  // snow on the upper part of the run only: `share` of its length
  const depthFor = (share: number) => {
    if (share >= 1) return () => 60;
    const i = Math.min(run.count - 1, Math.floor(run.count * share));
    const cut = run.line[i * 3 + 1];
    return (x: number, z: number) => (world.heightAt(x, z) >= cut ? 60 : 0);
  };
  const mid = (1 + SKI_UNTIL) / 2;
  resort.decideUses(depthFor(1));
  const full = run.use;
  resort.decideUses(depthFor(mid));
  const stays = run.use;
  const staysAt = run.cover;
  resort.decideUses(depthFor(SKI_UNTIL * 0.5));
  const gone = run.use;
  resort.decideUses(depthFor(0.9));
  const notYet = run.use;
  const notYetAt = run.cover;
  resort.decideUses(depthFor(1));
  const back = run.use;
  say(SKI_FROM === 1 && full === 'ski' && stays === 'ski', `${run.name}: skied with snow all over it, and still with snow on ${Math.round(staysAt * 100)}% of it: ${full}, ${stays}`);
  say(gone !== 'ski', `with snow on ${Math.round(SKI_UNTIL * 50)}% it is no ski run (${gone}; white on more than ${Math.round(PATH_CLEAR * 100)}% of it would make it neither)`);
  say(notYet !== 'ski' && back === 'ski', `back at ${Math.round(notYetAt * 100)}% it is not one again (${notYet}): it takes all of it (${back})`);
  // snow down the middle only: the edges lie bare, and that is no ski run
  {
    resort.decideUses(depthFor(SKI_UNTIL * 0.5));
    const half = run.width / 2 - 6;
    const near = (x: number, z: number): boolean => {
      for (let i = 0; i < run.count; i++) if (Math.hypot(run.line[i * 3] - x, run.line[i * 3 + 2] - z) < half) return true;
      return false;
    };
    resort.decideUses((x, z) => (near(x, z) ? 60 : 0));
    say(run.use !== 'ski', `snow down the middle and grass at the edges (${run.width} m wide) is no ski run: ${run.use}, ${Math.round(run.cover * 100)}% counted`);
  }
  // a run that is open and loses its snow on a short stretch: roped off, not walked across,
  // unless the owner has said that short stretches are walked
  {
    resort.decideUses(depthFor(1));
    const i0 = Math.floor(run.count * 0.5);
    const gapX = run.line[i0 * 3];
    const gapZ = run.line[i0 * 3 + 2];
    const gap = (x: number, z: number) => (Math.hypot(x - gapX, z - gapZ) < 22 ? 0 : 60);
    p.applySnow(gap, true, true);
    say(run.use === 'ski' && run.shutLength > 0 && run.walked === 0, `open, with a short stretch in the middle bare: ${Math.round(run.shutLength)} m roped off, ${Math.round(run.walked)} m walked`);
    // and it would not open like that
    resort.decideUses(depthFor(SKI_UNTIL * 0.5));
    resort.decideUses(gap);
    const strict = run.use;
    resort.setRules({ walkAcross: 80 });
    resort.decideUses(gap);
    const lenient = run.use;
    p.applySnow(gap, true, true);
    say(strict !== 'ski' && lenient === 'ski' && run.shutLength === 0 && run.walked > 0, `shut, with the same stretch bare, it does not open (${strict}); with "walked to 80 m" it does (${lenient}), and ${Math.round(run.walked)} m are walked, ${Math.round(run.shutLength)} m roped off`);
    resort.setRules({ walkAcross: 0 });
  }
  note(`a stretch counts as having the snow from ${SNOW_MIN} cm`);
  // put the mountain back as the weather has it
  setSnow(null);
  s.settle();
}

console.log('— 8. a save —');
{
  const a = lowRuns[0];
  const b = highRuns[0];
  resort.setRunRule(a.id, 'ski');
  resort.setRunRule(b.id, 'path');
  resort.setRunClosed(b.id, true);
  const t = resort.trails[0];
  if (t) {
    resort.setRunRule(t.id, 'path');
    resort.setRunClosed(t.id, true);
  }
  resort.setRules({ walkAcross: 40 });
  s.step(0.01);
  const data: ResortSave = { ...resort.serialize(), game: s.serialize() } as ResortSave;
  const text = JSON.stringify(data);
  const r2 = new Resort(world, density);
  r2.restore(JSON.parse(text));
  const a2 = r2.runs.find((r) => r.id === a.id)!;
  const b2 = r2.runs.find((r) => r.id === b.id)!;
  const t2 = t ? r2.trails.find((r) => r.id === t.id) : null;
  say(a2.rule === 'ski' && b2.rule === 'path' && b2.closed && a2.use === a.use && b2.use === b.use, `rules and today's uses come back: ${a2.name} ${a2.rule}/${a2.use}, ${b2.name} ${b2.rule}/${b2.use}${b2.closed ? ', shut' : ''}`);
  if (t && t2) say(t2.rule === 'path' && t2.closed && t2.use === t.use, `and the trail's: ${t2.name} ${t2.rule}/${t2.use}${t2.closed ? ', shut' : ''}`);
  say(r2.rules.walkAcross === 40, `and the rule for short bare stretches: walked to ${r2.rules.walkAcross} m`);
  resort.setRules({ walkAcross: 0 });
  const old = JSON.parse(text);
  for (const r of old.runs) {
    delete r.rule;
    delete r.is;
  }
  const r3 = new Resort(world, density);
  r3.restore(old);
  say(r3.runs.every((r) => r.rule === 'auto') && r3.rules.walkAcross === 40, 'a save from before the rules existed loads with every run on "By the snow"');
  delete old.rules;
  const r4 = new Resort(world, density);
  r4.restore(old);
  say(r4.rules.walkAcross === 0, 'and one without the standing rules loads with bare stretches roped off');
}

console.log('— 9. who thinks of coming, by the date —');
{
  const row = (f: (d: number) => number): string => [1, 20, 21, 22, 23, 24, 30, 35, 36, 37, 38, 39, 40].map((d) => `d${d} ${Math.round(f(d) * 100)}%`).join(' ');
  note(`skiers:  ${row(skiersByDate)}`);
  note(`walkers: ${row(walkersByDate)}`);
  say(skiersByDate(10) === 1 && skiersByDate(30) < 0.3 && skiersByDate(40) > skiersByDate(37) && walkersByDate(30) === 1 && walkersByDate(10) < 0.5, 'skiers in full through the winter, few in high summer, more each week of autumn; walkers in full in summer, a few in winter');
}

console.log('— 10. the cannons’ months, the lights, and the accounts by the year —');
{
  const day = s.clock.day;
  const year0 = Math.floor((day - 1) / 40) * 40;
  const may = (d: number, mode: 'autumn' | 'winter' | 'cold'): boolean => {
    s.clock.day = year0 + d;
    s.snowmaking = mode;
    return s.makingSeason;
  };
  say(may(10, 'winter') && may(10, 'autumn') && may(10, 'cold'), 'in January the cannons may make snow on any of the three settings');
  say(!may(38, 'winter') && may(38, 'autumn') && may(38, 'cold'), 'in late October: not on "Dec to April", but on "late Oct to April" and on "any cold night"');
  say(!may(30, 'winter') && !may(30, 'autumn') && may(30, 'cold'), 'in high summer only on "any cold night"');
  s.clock.day = day;
  s.snowmaking = 'winter';
  const kept = s.serialize().guns;
  s.snowmaking = 'autumn';
  say(kept === 'winter' && s.serialize().guns === undefined, 'the setting is written into the save where it is not the usual one');

  const r = resort.runs[0];
  const was = { use: r.use, closed: r.closed, lights: r.lights, on: r.lightsOn };
  resort.setRunLights(r.id, { fitted: true, on: true });
  r.closed = false;
  r.use = 'path';
  const asPath = resort.litLength;
  r.use = 'ski';
  const asRun = resort.litLength;
  say(asPath === 0 && Math.abs(asRun - r.length) < 1, `floodlights count only on a run that is skied today: ${Math.round(asPath)} m lit as a path, ${Math.round(asRun)} m as a ski run`);
  r.use = was.use;
  r.closed = was.closed;
  resort.setRunLights(r.id, { fitted: was.lights, on: was.on });

  // a game saved when the accounts were closed twice a year
  const g = s.goals;
  const now = g.serialize();
  const half = (winter: boolean, year: number, visitors: number, profit: number) => ({ winter, year, days: 20, visitors, profit, mood: 60, best: 500 });
  g.restore({ ...now, seasons: [half(true, 1, 10000, 150000), half(false, 1, 6000, -1000), half(true, 2, 12000, 200000)], running: { ...half(false, 2, 1500, 300), days: 5, moodN: 5 } } as never);
  const y1 = g.seasons[0];
  say(g.seasons.length === 1 && y1.days === 40 && y1.visitors === 16000 && y1.skiers === 10000 && y1.profit === 149000, `half-year accounts in an old save are joined: year 1 ${y1.days} days, ${y1.visitors} visitors of whom ${y1.skiers} to ski, € ${y1.profit}`);
  say(g.running.year === 2 && g.running.days === 25 && g.running.visitors === 13500 && g.running.skiers === 12000, `and the year that was running goes on as one: year ${g.running.year}, ${g.running.days} days, ${g.running.visitors} visitors`);
  g.restore(now);
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
