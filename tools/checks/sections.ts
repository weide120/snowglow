import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Lift, Resort, runningShare, runsInParts, sectionName } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { GuestState } from '../../src/sim/people';
import { LIFT_ORDER, LIFT_TYPES, PACES, PACE_ORDER, carrierCount, liftCapacity, ropeSpeed, runningRate } from '../../src/sim/liftTypes';

// Lifts in parts and at part pace:
// 1. Half and a third carry a half and a third, for about 55 % and 40 % of the power.
// 2. A gondola with a mid-station is two sections: each has its own wind and its own switch; with
//    one shut nobody is taken across it, and the other goes on carrying people.
// 3. A standing lift can be given a new leg at either end and keeps its name, id and settings.
// 4. A lift on automatic pace goes up for the morning queue and comes down when it is quiet.
// 5. All of it survives a save, and a save from before the paces loads.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const make = (bare = false) => {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  if (!bare) resort.buildStarter();
  return { world, resort };
};
const within = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

console.log('— the paces —');
{
  let ok = true;
  for (const id of LIFT_ORDER) {
    if (id === 'drag') continue;
    const t = LIFT_TYPES[id];
    const full = liftCapacity(t);
    for (const p of PACE_ORDER) {
      const share = PACES[p].share;
      // what the rope really carries: seats passing a point each hour, with the cabins of a 1.5 km line
      const n = carrierCount(t, 1500, p);
      const real = (3600 * t.seats * ropeSpeed(t, p) * n) / 3000;
      if (!within(liftCapacity(t, p), full * share, 0.01) || !within(real, full * share, 0.08) || !within(runningRate(t, [], p), t.runningPerHour * PACES[p].cost, 0.001)) {
        ok = false;
        console.log(`     ${id} at ${p}: ${liftCapacity(t, p)}/h on paper, ${Math.round(real)}/h on the rope, of ${full}`);
      }
    }
  }
  const t = LIFT_TYPES.chair6;
  say(ok, `every lift carries a half and a third at half and a third pace: a ${t.short} ${liftCapacity(t)} / ${liftCapacity(t, 'half')} / ${liftCapacity(t, 'third')} an hour for € ${Math.round(runningRate(t, [], 'full'))} / ${Math.round(runningRate(t, [], 'half'))} / ${Math.round(runningRate(t, [], 'third'))} an hour`);
}

console.log('— a gondola in two sections —');
const built = (() => {
  const { resort } = make();
  const first = resort.lifts[0];
  const up = first ? resort.upgradeLift(first.id, 'gondola') : null;
  if (!up) return null;
  // the mid-station where a run comes nearest the middle of the line, so that people can ski away from it
  let at = { x: (up.base.x + up.top.x) / 2, z: (up.base.z + up.top.z) / 2 };
  let best = Infinity;
  for (let f = 0.35; f <= 0.65; f += 0.05) {
    const x = up.base.x + (up.top.x - up.base.x) * f;
    const z = up.base.z + (up.top.z - up.base.z) * f;
    for (const r of resort.runs) {
      const near = Resort.nearestOn(r, x, z);
      if (near.d >= best) continue;
      const toward = Math.max(0, 1 - (r.width / 2 + 30) / Math.max(1, near.d));
      const spot = { x: x + (near.x - x) * toward, z: z + (near.z - z) * toward };
      if (resort.planStation(up, spot.x, spot.z).plan.issues.length) continue;
      best = near.d;
      at = spot;
    }
  }
  const g = resort.addStation(up.id, at.x, at.z);
  return g ? { resort, g } : null;
})();
say(!!built, built ? `${built.g.name} is a gondola with a mid-station: ${built.g.sections.map((s, k) => `${sectionName(k, built.g.sections.length)} ${Math.round(s.to - s.from)} m`).join(', ')}` : 'could not build a gondola with a mid-station');
if (built) {
  const { resort } = built;
  let g: Lift = built.g;
  say(runsInParts(g) && g.sections.length === 2 && within(g.sections[1].to, g.length, 0.02), `it runs in parts, and its sections add up to its length (${Math.round(g.sections[1].to)} of ${Math.round(g.length)} m)`);
  const worst = Math.max(...g.sections.map((s) => s.exposure));
  say(within(worst, g.exposure, 0.001), `the windier section is as exposed as the line as a whole (${g.sections.map((s) => s.exposure.toFixed(2)).join(' and ')}, line ${g.exposure.toFixed(2)})`);

  // wind that stops only the windier section
  const limit = resort.windLimit(g);
  const hi = g.sections[0].exposure > g.sections[1].exposure ? 0 : 1;
  const lo = 1 - hi;
  const spread = g.sections[hi].exposure / Math.max(0.01, g.sections[lo].exposure);
  if (spread > 1.04) {
    resort.setWind(0);
    const general = (limit / g.sections[hi].exposure) * Math.min(1.02, (1 + spread) / 2);
    resort.setWind(general);
    say(g.sections[hi].status === 'wind' && g.sections[lo].status === 'running' && g.status === 'running', `gusts of ${Math.round(g.sections[hi].windNow)} km/h on the ${sectionName(hi, 2)} (limit ${limit}) stop it alone; the ${sectionName(lo, 2)} with ${Math.round(g.sections[lo].windNow)} runs on, and the lift counts as running (${Math.round(runningShare(g) * 100)} % of it)`);
    resort.setWind(general * spread * 1.05);
    say(g.status === 'wind' && g.sections.every((s) => s.status === 'wind'), 'more wind stops both sections, and then the lift counts as stopped by wind');
    resort.setWind((limit - 4) / g.sections[hi].exposure);
    say(g.sections[hi].status === 'wind', 'it does not start again until the gusts are 8 km/h under the limit');
    resort.setWind(0);
    say(g.status === 'running' && g.sections.every((s) => s.status === 'running'), 'with the wind gone both run again');
  } else console.log(`     (both sections are about as exposed here, ${g.sections.map((s) => s.exposure.toFixed(2)).join(' and ')}: no wind stops only one)`);

  // the news tells which section
  {
    const s = new Session(resort, seed);
    const told: string[] = [];
    s.news = (text) => void told.push(text);
    g.sections[1].exposure = Math.max(g.sections[1].exposure, g.sections[0].exposure * 1.5);
    resort.setWind((limit / g.sections[1].exposure) * 1.03);
    resort.setWind(0);
    say(told.some((t) => t.includes('upper section') && t.includes('stopped')) && told.some((t) => t.includes('upper section') && t.includes('running again')), `the news names the section: “${told[0] ?? ''}” then “${told[1] ?? ''}”`);
  }

  // the owner's switch: a day open, then a day with the upper section shut
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  const p = s.people;
  const sample = (day: number, from: number) => {
    const seen = { low: 0, high: 0, across: 0, queuedAcross: 0 };
    while (!(s.clock.day === day && s.clock.hour >= 16.4)) {
      s.step(2);
      if (s.clock.day !== day || s.clock.hour < from) continue;
      if (Math.round(s.clock.time) % 30 > 1) continue;
      for (const guest of p.guests) {
        if (!guest.lift || guest.lift.lift.id !== g.id) continue;
        const a = Math.min(guest.station, guest.dest);
        const b = Math.max(guest.station, guest.dest);
        const across = b > 1;
        if (guest.state === GuestState.Ride) {
          if (b <= 1) seen.low++;
          else if (a >= 1) seen.high++;
          if (across) seen.across++;
        } else if (guest.state === GuestState.Queue && across && guest.wait > 60) seen.queuedAcross++;
      }
    }
    return seen;
  };
  g = resort.lifts.find((l) => l.id === g.id)!;
  const open = sample(s.clock.day + 1, 9.5);
  const ridesOpen = p.lifts.get(g.id)!.ridesToday;
  say(open.across > 0, `with both sections open people ride to the top: ${ridesOpen} rides in the day`);
  // (at seven the next morning: the session's own weather must not be the one to stop it)
  while (s.clock.hour < 8 || s.clock.hour > 9) s.step(2);
  resort.setSectionShut(g.id, 1, true);
  say(g.sections[1].status === 'closed' && g.sections[0].status === 'running' && g.status === 'running', 'the owner shuts the upper section: the lower runs on');
  const shutDay = s.clock.day;
  const shut = sample(shutDay, 9.5);
  const ridesShut = p.lifts.get(g.id)!.ridesToday;
  say(shut.across === 0 && shut.high === 0 && ridesShut > 50, `with the upper section shut nobody rides onto it (seen riding across it: ${shut.across}); the lower section gave ${ridesShut} rides`);
  say(shut.queuedAcross === 0, `and nobody stands in the queue for it more than a minute (${shut.queuedAcross} seen)`);
  resort.setSectionShut(g.id, 1, false);
  say(g.sections[1].status !== 'closed', 'opened again, it takes the wind as it finds it');

  // a shut stretch stays shut when the line is changed beyond it
  {
    resort.setSectionShut(g.id, 1, true);
    const ux = (g.top.x - g.base.x) / g.length;
    const uz = (g.top.z - g.base.z) / g.length;
    let longer: Lift | null = null;
    for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1]) {
      for (let d = 420; d >= 180 && !longer; d -= 40) {
        const x = g.top.x + (ux * Math.cos(turn) - uz * Math.sin(turn)) * d;
        const z = g.top.z + (ux * Math.sin(turn) + uz * Math.cos(turn)) * d;
        if (!resort.planLeg(g, x, z).plan.issues.length) longer = resort.addLeg(g.id, x, z);
      }
      if (longer) break;
    }
    if (longer) {
      say(longer.sections.length === 3 && longer.sections.map((x) => x.shut).join() === 'false,true,false', `a new leg on a gondola makes a third section; the one that was shut stays shut (${longer.sections.map((x, k) => `${sectionName(k, 3)} ${x.status}`).join(', ')})`);
      const back = resort.removeStation(longer.id, 2);
      say(!!back && back.sections.length === 2 && !back.sections[1].shut, 'taking out the station between a shut and an open section leaves the joined one open');
      resort.undo();
      resort.undo();
      g = resort.lifts.find((l) => l.id === g.id)!;
      say(g.sections.length === 2 && g.sections[1].shut, 'undo brings the line back as it was, the upper section still shut');
    } else console.log('     (no room for a leg beyond the top of the gondola on this mountain)');
    resort.setSectionShut(g.id, 1, false);
  }

  // the save
  const data = JSON.parse(JSON.stringify(resort.serialize()));
  resort.setSectionShut(g.id, 0, true);
  resort.setLiftPace(g.id, 'third');
  const data2 = JSON.parse(JSON.stringify(resort.serialize()));
  const { resort: again } = make(true);
  again.restore(data2);
  const g2 = again.lifts.find((l) => l.id === g.id);
  say(!!g2 && g2.sections[0].shut && !g2.sections[1].shut && g2.pace === 'third' && g2.capacity === liftCapacity(LIFT_TYPES.gondola, 'third') && !('shut' in data.lifts.find((l: { id: number }) => l.id === g.id)), 'a shut section and the pace come back from a save');
  const old = JSON.parse(JSON.stringify(data));
  for (const l of old.lifts) {
    delete l.pace;
    delete l.shut;
    l.carriers = 0.75;
  }
  const { resort: older } = make(true);
  older.restore(old);
  say(older.lifts.every((l) => l.type === 'drag' || l.pace === 'half'), 'a save from before the paces, with chairs taken off the line, loads at half pace');
}

console.log('— a new leg —');
{
  const { world, resort } = make();
  const l = resort.lifts[0];
  resort.setLiftPace(l.id, 'half');
  const before = { id: l.id, name: l.name, len: l.length, stations: l.stations.length, cost: l.cost };
  const ux = (l.top.x - l.base.x) / l.length;
  const uz = (l.top.z - l.base.z) / l.length;
  let found: { x: number; z: number; cost: number; end: string } | null = null;
  for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1]) {
    for (let d = 420; d >= 180 && !found; d -= 40) {
      const x = l.top.x + (ux * Math.cos(turn) - uz * Math.sin(turn)) * d;
      const z = l.top.z + (ux * Math.sin(turn) + uz * Math.cos(turn)) * d;
      const lp = resort.planLeg(l, x, z);
      if (!lp.plan.issues.length) found = { x, z, cost: lp.cost, end: lp.end };
    }
    if (found) break;
  }
  say(!!found && found.end === 'top', found ? `a leg of the ${LIFT_TYPES[l.type].short} beyond the top station can be planned: € ${found.cost.toLocaleString('en')}` : `no room for a leg beyond the top of ${l.name}`);
  if (found) {
    const hist = resort.history.length;
    const longer = resort.addLeg(l.id, found.x, found.z)!;
    say(!!longer && longer.id === before.id && longer.name === before.name && longer.stations.length === before.stations + 1 && longer.length > before.len + 150 && longer.pace === 'half', `${longer.name} is ${Math.round(longer.length - before.len)} m longer with ${longer.stations.length} stations, the same id, name and pace`);
    say(longer.sections.length === longer.stations.length - 1 && !runsInParts(longer) && Math.abs(longer.stations[before.stations - 1].x - l.top.x) < 1, 'its old top station is a station on the way; a chairlift is one rope and does not run in parts');
    say(resort.history.length === hist + 1 && resort.undo() && resort.lifts.find((x) => x.id === before.id)!.stations.length === before.stations, 'undo takes the leg off again');
    void world;
  }
  // from the valley station back
  const l2 = resort.lifts[0];
  let back: ReturnType<Resort['planLeg']> | null = null;
  for (const turn of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
    for (let d = 160; d <= 400 && !(back && !back.plan.issues.length); d += 40) {
      const x = l2.base.x - (ux * Math.cos(turn) - uz * Math.sin(turn)) * d;
      const z = l2.base.z - (ux * Math.sin(turn) + uz * Math.cos(turn)) * d;
      back = resort.planLeg(l2, x, z);
    }
    if (back && !back.plan.issues.length) break;
  }
  if (back && !back.plan.issues.length) say(back.end === 'base' && Math.abs(back.plan.stations[1].x - l2.base.x) < 1, `a leg back from the valley station can be planned too: € ${back.cost.toLocaleString('en')}`);
  else console.log(`     (no room below the valley station of ${l2.name} on this mountain: ${back?.plan.issues[0] ?? ''})`);
  const near = resort.planLeg(l2, l2.top.x + ux * 60, l2.top.z + uz * 60);
  say(near.plan.issues.length > 0, `a leg of 60 m is refused: “${near.plan.issues[0] ?? ''}”`);
}

console.log('— automatic pace —');
{
  const { resort } = make();
  const l = resort.lifts[0];
  resort.setLiftPace(l.id, 'auto');
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  const at: Record<string, number> = { full: 0, half: 0, third: 0 };
  let steps = 0;
  let last = l.paceNow;
  let worst = 0;
  let cost = 0;
  let fullCost = 0;
  const day = s.clock.day + 1;
  while (!(s.clock.day === day && s.clock.hour >= 16.9)) {
    s.step(2);
    if (s.clock.day !== day || s.clock.hour < 8.5) continue;
    const now = resort.lifts[0];
    at[now.paceNow] += 2;
    cost += runningRate(LIFT_TYPES[now.type], now.addons, now.paceNow) * 2;
    fullCost += runningRate(LIFT_TYPES[now.type], now.addons, 'full') * 2;
    if (now.paceNow !== last) {
      steps++;
      last = now.paceNow;
    }
    const lr = s.people.lifts.get(now.id);
    if (lr) worst = Math.max(worst, lr.waitNow);
  }
  const total = at.full + at.half + at.third;
  const pct = (v: number) => `${Math.round((v / total) * 100)} %`;
  console.log(`     ${l.name} over the day: full ${pct(at.full)}, half ${pct(at.half)}, a third ${pct(at.third)}; ${steps} changes; longest usual wait ${Math.round(worst)} s; power ${Math.round((cost / fullCost) * 100)} % of a day at full`);
  say(at.full > 0 && at.full < total, 'it went up to full for the queue and did not stay there all day');
  say(steps >= 2 && steps <= 24, `it changed pace ${steps} times in the day, not every few minutes`);
  say(cost < fullCost * 0.97, `and it cost less to turn than a day at full (${Math.round((cost / fullCost) * 100)} %)`);
}

console.log(failed ? `${failed} FAILED` : 'all held');
process.exit(failed ? 1 : 0);
