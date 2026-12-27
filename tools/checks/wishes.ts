import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Lift, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { VIEW_FINE } from '../../src/sim/scenery';
import { HARD_QUEUE, Journey, WishDay, hardToReach, liftAims, soughtAims } from '../../src/sim/wishes';
import { aimLabel, goingRows, hardLine, liftGoing, percents, wishAt, wishLines, wishNote, wishSection } from '../../src/ui/wishes';

// Where people want to go: not where they are (the map of traffic shows that), but where they are trying to get to.
//   - every journey the game counts is one that happened: that guest did ride those lifts, in that
//     order, and did then come to that place (watched from outside, guest by guest, all day)
//   - the shares on a lift's card are those journeys and add up to 100 %
//   - the card, the lines of the map and the "wanted but hard to reach" list are the same figures
//   - one crowded lift to a place shows as hard to reach, and names the lift
//   - a second lift from the same base to the same top takes a share of the first one's places
//   - a lift that leads nowhere wanted says so
//   - summer: the view at the end of a path is somewhere people ride up for
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const note = (text: string) => console.log(`     ${text}`);
const pc = (v: number) => `${(v * 100).toFixed(1)} %`;

interface Seen {
  rides: { lift: number; t: number }[];
  cursor: number;
  events: { key: string; t: number }[];
  ridden: number;
  lastRun: number;
  eating: boolean;
  looked: number;
  gone: boolean;
}

/** One day, watched from outside: what each guest rode and where each came to, read off their state alone. */
function watchDay(s: Session): { day: WishDay; log: Journey[]; seen: Map<number, Seen>; rides: Map<number, number>; step: number } {
  const p = s.people;
  const log: Journey[] = [];
  p.wishToday.log = log;
  const seen = new Map<number, Seen>();
  let rides = new Map<number, number>();
  let step = 0;
  for (;;) {
    const before = s.clock.time;
    const turned = s.step(1).newDay;
    if (turned) break;
    step = Math.max(step, s.clock.time - before);
    const now = s.clock.time;
    const here = new Set<number>();
    for (const g of p.guests) {
      here.add(g.id);
      let w = seen.get(g.id);
      if (!w) seen.set(g.id, (w = { rides: [], cursor: 0, events: [], ridden: 0, lastRun: -1, eating: false, looked: 0, gone: false }));
      // on a chair or in a cabin they were not on before
      while (w.ridden < g.rides) {
        w.rides.push({ lift: g.lift ? g.lift.lift.id : -1, t: now });
        w.ridden++;
      }
      if (g.lastRun !== w.lastRun) {
        if (g.lastRun >= 0) w.events.push({ key: `run:${g.lastRun}`, t: now });
        w.lastRun = g.lastRun;
      }
      // at a table they were not at a moment ago
      if (g.hut && !w.eating) w.events.push({ key: `eat:${g.hut.id}`, t: now });
      w.eating = g.hut !== null;
      if (g.sawVillage && !w.events.some((e) => e.key === 'village')) w.events.push({ key: 'village', t: now });
      if (g.looked.size > w.looked) {
        w.events.push({ key: 'view', t: now });
        w.looked = g.looked.size;
      }
    }
    for (const [id, w] of seen) {
      if (here.has(id) || w.gone) continue;
      w.gone = true;
      w.events.push({ key: 'home', t: now });
    }
    rides = new Map([...p.lifts.values()].map((lr) => [lr.lift.id, lr.ridesToday]));
  }
  return { day: p.wishYesterday, log, seen, rides, step };
}

const fresh = () => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  s.news = (() => {}) as typeof s.news;
  return { resort, s };
};

/** A hut within a few steps of a lift's top station: lunch that has to be ridden up to. */
const hutAtTop = (resort: Resort, lift: Lift): boolean => {
  const top = lift.stations[lift.stations.length - 1];
  for (let r = 30; r < 140; r += 10) {
    for (let a = 0; a < 6.3; a += 0.4) {
      const plan = resort.planBuilding('hut', top.x + Math.cos(a) * r, top.z + Math.sin(a) * r);
      if (plan.issues.length) continue;
      resort.addBuilding(plan);
      return true;
    }
  }
  return false;
};

{
  const probe = new Resort(world, density);
  probe.buildStarter();
  if (!probe.lifts.length || !probe.runs.length) {
    console.log(`seed ${seed}: the mountain is handed over bare; nothing to check`);
    process.exit(0);
  }
}

const liftName = (resort: Resort) => (id: number) => resort.lifts.find((l) => l.id === id)?.name ?? '';
const main = (resort: Resort): Lift => resort.lifts.slice().sort((a, b) => b.length - a.length)[0];

/** The same shares worked out from the journeys written down one by one. */
const fromLog = (log: Journey[]): Map<number, Map<string, number>> => {
  const out = new Map<number, Map<string, number>>();
  for (const j of log) {
    for (const lift of new Set(j.lifts)) {
      let m = out.get(lift);
      if (!m) out.set(lift, (m = new Map()));
      m.set(j.key, (m.get(j.key) ?? 0) + 1);
    }
  }
  return out;
};

console.log(`— seed ${seed}: the tally against what people did —`);
{
  const { resort, s } = fresh();
  const A = main(resort);
  const hut = hutAtTop(resort, A);
  if (!hut) note('(no place for a hut by the top station on this mountain)');
  const { day, log, seen, rides, step } = watchDay(s);
  say(day.journeys > 200 && log.length === day.journeys, `${day.journeys} journeys by lift counted in a day, each written down`);

  // every journey: those rides, in that order, and then that place
  let wrongRides = 0;
  let noArrival = 0;
  let letGo = 0;
  let early = 0;
  const tol = step * 2 + 1;
  for (const j of log) {
    const w = seen.get(j.guest);
    if (!w) {
      wrongRides++;
      continue;
    }
    // the rides up to the moment they got there, the last of them being this journey's
    let end = w.cursor;
    while (end < w.rides.length && w.rides[end].t <= j.at + tol) end++;
    const start = end - j.lifts.length;
    if (start < w.cursor || j.lifts.some((id, k) => w.rides[start + k].lift !== id)) {
      // (the watcher sees a ride a step after it began: one boarded in the very step of arriving is the next journey's)
      const alt = start - 1;
      if (alt >= w.cursor && j.lifts.every((id, k) => w.rides[alt + k].lift === id)) {
        letGo += alt - w.cursor;
        w.cursor = alt + j.lifts.length;
      } else {
        wrongRides++;
        if (wrongRides <= 4) note(`guest ${j.guest}: journey to ${j.key} at ${j.at.toFixed(0)} by lifts ${j.lifts.join(',')}; seen rides ${w.rides.map((r) => `${r.lift}@${r.t.toFixed(0)}`).join(' ')} (cursor ${w.cursor}); events ${w.events.map((e) => `${e.key}@${e.t.toFixed(0)}`).join(' ')}`);
      }
    } else {
      letGo += start - w.cursor;
      w.cursor = end;
    }
    const kind = j.key.startsWith('view') ? 'view' : j.key;
    if (!w.events.some((e) => e.key === kind && Math.abs(e.t - j.at) <= tol + (kind === 'home' ? step * 2 : 0))) noArrival++;
    if (j.lifts.length && w.rides.length && w.rides[Math.max(0, w.cursor - 1)].t > j.at + tol) early++;
  }
  let pending = 0;
  let all = 0;
  for (const w of seen.values()) {
    all += w.rides.length;
    pending += w.rides.length - w.cursor;
  }
  say(wrongRides === 0, `every journey is made of the rides that guest was seen to take, in that order (${wrongRides} are not)`);
  say(noArrival === 0, `and ends where that guest was seen to arrive, at that moment (${noArrival} do not)`);
  say(early === 0, `no ride is counted toward a place reached before it (${early})`);
  say(pending + letGo <= all * 0.01, `${all} rides seen: ${all - pending - letGo} are in a journey, ${letGo} let go as wandering, ${pending} led nowhere by the day's end`);
  let offCount = 0;
  for (const lr of s.people.lifts.values()) {
    let n = 0;
    for (const w of seen.values()) for (const r of w.rides) if (r.lift === lr.lift.id) n++;
    if (n !== (rides.get(lr.lift.id) ?? 0)) offCount++;
  }
  say(offCount === 0, 'the rides seen are the rides each lift counted itself');

  // the card is those journeys
  const mine = fromLog(log);
  let differ = 0;
  let sums = 0;
  for (const l of resort.lifts) {
    const a = liftAims(day, l.id);
    const m = mine.get(l.id) ?? new Map<string, number>();
    if (a.rows.length !== m.size || a.rows.some((r) => m.get(r.aim.key) !== r.n)) differ++;
    const rows = goingRows(day, l.id);
    const sum = rows.reduce((t, r) => t + r.pct, 0);
    if (a.riders ? sum !== 100 : sum !== 0) sums++;
    if (Math.abs(a.rows.reduce((t, r) => t + r.share, 0) - (a.riders ? 1 : 0)) > 1e-9) sums++;
    note(`${l.name}: ${rows.map((r) => `${r.pct} % ${r.label}`).join(', ') || 'nobody'} (${a.riders} riders)`);
  }
  say(differ === 0, 'each lift’s card holds exactly those journeys');
  say(sums === 0, 'and its shares add up to 100 %');
  say(percents([1, 1, 1]).reduce((a, b) => a + b, 0) === 100 && percents([0.4, 0.4, 0.2, 0.004]).reduce((a, b) => a + b, 0) === 100, 'whole per cents always add up to 100');

  // plain sense: the first thing each rider came to after the ride, whatever they had got on for
  let worst = 0;
  let worstAt = '';
  for (const l of resort.lifts) {
    const naive = new Map<string, number>();
    let n = 0;
    for (const w of seen.values()) {
      for (const r of w.rides) {
        if (r.lift !== l.id) continue;
        const next = w.events.find((e) => e.t > r.t);
        if (!next) continue;
        n++;
        naive.set(next.key, (naive.get(next.key) ?? 0) + 1);
      }
    }
    const a = liftAims(day, l.id);
    if (n < 50 || !a.riders) continue;
    const keys = new Set([...naive.keys(), ...a.rows.map((r) => (r.aim.key.startsWith('view') ? 'view' : r.aim.key))]);
    for (const k of keys) {
      const card = a.rows.filter((r) => (r.aim.key.startsWith('view') ? 'view' : r.aim.key) === k).reduce((t, r) => t + r.share, 0);
      const d = Math.abs(card - (naive.get(k) ?? 0) / n);
      if (d > worst) {
        worst = d;
        worstAt = `${l.name} → ${k}`;
      }
    }
  }
  say(worst < 0.15, `the shares are near enough the first thing each rider came to after getting off (furthest apart: ${pc(worst)} at ${worstAt || '–'})`);
  if (hut) {
    const eat = [...day.aims.values()].find((t) => t.aim.kind === 'eat');
    say(!!eat && eat.rode > 20 && (liftAims(day, A.id).rows.find((r) => r.aim.kind === 'eat')?.share ?? 0) > 0.05, `the hut by the top station is somewhere people ride up to: ${eat?.rode ?? 0} came by lift, ${pc(liftAims(day, A.id).rows.find((r) => r.aim.kind === 'eat')?.share ?? 0)} of the ${A.name}'s riders`);
  }
  const home = day.aims.get('home');
  say(!home || home.came === home.rode, 'the way home counts those who rode a lift to get home');

  console.log('— the card, the map and the list say the same —');
  const flows = new Map<string, number>();
  for (const j of log) {
    const k = `${j.lifts[0]}:${j.from}>${j.key}`;
    flows.set(k, (flows.get(k) ?? 0) + 1);
  }
  const most = Math.max(0, ...flows.values());
  const want = [...flows.values()].filter((n) => n >= Math.max(2, most * 0.015)).sort((a, b) => b - a);
  const map = wishLines(day, resort);
  say(map.lines.length === want.length && map.lines.every((l, i) => l.n === want[i]), `the map draws ${map.lines.length} lines, each as wide as the journeys from that station to that place (${want.slice(0, 5).join(', ')}${want.length > 5 ? ', …' : ''})`);
  const rode = [...day.aims.values()].filter((t) => t.rode > 0).map((t) => t.rode).sort((a, b) => b - a);
  say(map.spots.length === rode.length && map.spots.every((sp, i) => sp.n === rode[i]), `and rings ${map.spots.length} places, each by how many rode up for it`);
  let cardLine = 0;
  for (const [k, n] of flows) {
    const [from, key] = k.split('>');
    const row = liftAims(day, Number(from.split(':')[0])).rows.find((r) => r.aim.key === key);
    if (!row || row.n < n) cardLine++;
  }
  say(cardLine === 0, 'every line on the map is a row on the card of the lift it starts at, with at least as many riders');
  const section = wishSection({ day, when: 'today' }, liftName(resort));
  const sought = soughtAims(day).slice(0, 5);
  say(sought.length > 0 && sought.every((t) => section.includes(aimLabel(t.aim)) && section.includes(`<em>${t.came.toLocaleString('en')}</em>`)), `the Visitors window lists the places most sought with the same counts (${sought.map((t) => `${aimLabel(t.aim)} ${t.came}`).join(', ')})`);
  const text = wishNote({ day, when: 'today' }, liftName(resort));
  say(text.includes(aimLabel(sought[0].aim)) && text.includes(day.journeys.toLocaleString('en')), 'the map’s note names the place most sought and the number of journeys');
  const at = wishAt({ day, when: 'today' }, resort, sought[0].aim.x, sought[0].aim.z);
  const station = A.stations[0];
  const atStation = wishAt({ day, when: 'today' }, resort, station.x, station.z);
  say(at.startsWith(aimLabel(sought[0].aim)) && atStation.startsWith(A.name), `pointing at a place or a station reads out the same figures ("${at.slice(0, 70)}…")`);
  const g = liftGoing({ day, when: 'today' }, A.id);
  say(g.rows.length > 0 && g.rows.reduce((t, r) => t + r.pct, 0) === 100 && /riders today/.test(g.foot), `the card's list: ${g.rows.map((r) => `${r.pct} % ${r.label}`).join(', ')}`);
}

console.log('— one crowded lift, and a second beside it —');
{
  const { resort, s } = fresh();
  const A = main(resort);
  const hut = hutAtTop(resort, A);
  // the lift turns with a third of its chairs: the queue at the bottom is the only way up
  resort.setLiftPace(A.id, 'third');
  const one = watchDay(s);
  const a1 = liftAims(one.day, A.id);
  const hard = hardToReach(one.day);
  const lr = s.people.lifts.get(A.id)!;
  note(`${A.name} at a third: ${a1.riders} riders, ${a1.shied} sent elsewhere by its queue; hard to reach: ${hard.map((h) => `${aimLabel(h.aim)} (${hardLine(h, liftName(resort))})`).join('; ') || 'nothing'}`);
  // (the place that is reached by this lift and no other: on some mountains the nursery lift leads on to a run as well)
  const was = hard.find((h) => h.lift === A.id && h.liftShare >= 0.9);
  say(!!was && was.queue >= HARD_QUEUE, `what lies at its top is wanted but hard to reach: ${was ? `${aimLabel(was.aim)}, ${Math.round(was.queue)} s in the queue on the way, ${pc(was.liftShare)} by the ${A.name}` : 'nothing listed that is reached by it alone'}`);
  say(a1.shied > 0, `its queue sent ${a1.shied} people elsewhere who would have ridden it`);
  say(hard.every((h) => Math.abs(h.rode - one.log.filter((j) => j.key === h.aim.key).length) === 0), 'the list counts the same journeys as the cards');
  const section = wishSection({ day: one.day, when: 'yesterday' }, liftName(resort));
  say(!!was && section.includes('Wanted but hard to reach') && section.includes(aimLabel(was.aim)) && section.includes(A.name), 'the Visitors window names the place and the lift');
  void lr;

  // a second lift from the same foot to the same top
  const ux = (A.top.x - A.base.x) / A.length;
  const uz = (A.top.z - A.base.z) / A.length;
  let B: Lift | null = null;
  for (const side of [45, -45, 60, -60, 80, -80, 100, -100]) {
    for (const type of ['chair4', 'chair6', 'gondola'] as const) {
      if (B) break;
      for (const [back, short] of [[0, 0], [10, 10], [20, 30], [0, 40]]) {
        const plan = resort.planLift(type, [
          { x: A.base.x - uz * side + ux * back, z: A.base.z + ux * side + uz * back },
          { x: A.top.x - uz * side - ux * short, z: A.top.z + ux * side - uz * short },
        ]);
        if (plan.issues.length) continue;
        B = resort.addLift(plan) as Lift;
        break;
      }
    }
  }
  // and one that goes where nothing is: up the valley side, away from every run
  let C: Lift | null = null;
  for (let turn = 0.6; turn < 5.8 && !C; turn += 0.3) {
    for (const len of [420, 560, 320]) {
      const dx = ux * Math.cos(turn) - uz * Math.sin(turn);
      const dz = ux * Math.sin(turn) + uz * Math.cos(turn);
      const bx = A.base.x + dx * 70;
      const bz = A.base.z + dz * 70;
      const tx = bx + dx * len;
      const tz = bz + dz * len;
      // nothing within a walk of its top: no run, no station, no door
      const lonely = resort.runs.every((r) => {
        for (let i = 0; i < r.count; i++) if (Math.hypot(r.line[i * 3] - tx, r.line[i * 3 + 2] - tz) < 260) return false;
        return true;
      });
      if (!lonely || resort.lifts.some((l) => l.stations.some((st) => Math.hypot(st.x - tx, st.z - tz) < 260)) || resort.buildings.some((b) => Math.hypot(b.x - tx, b.z - tz) < 260)) continue;
      if (world.heightAt(tx, tz) - world.heightAt(bx, bz) < 30) continue;
      const plan = resort.planLift('chair', [{ x: bx, z: bz }, { x: tx, z: tz }]);
      if (plan.issues.length) continue;
      const built = resort.addLift(plan) as Lift;
      // (a car park or a station a long walk from the top would make it a way home: it has to lead nowhere at all)
      s.step(0.01);
      const net = s.people.net;
      if (net.nodes[net.stationNode(built, built.stations.length - 1)].out.some((e) => e.kind !== 'lift' || e.lift !== built)) {
        resort.removeLift(built.id);
        continue;
      }
      C = built;
      break;
    }
  }
  if (!B) note('(no line beside the first lift could be built on this mountain)');
  if (!C) note('(no line to nowhere could be built on this mountain)');
  const two = watchDay(s);
  if (B) {
    const a = liftAims(two.day, A.id);
    const b = liftAims(two.day, B.id);
    const share = b.riders / Math.max(1, a.riders + b.riders);
    note(`${A.name}: ${a.rows.slice(0, 4).map((r) => `${pc(r.share)} ${aimLabel(r.aim)}`).join(', ')} (${a.riders})`);
    note(`${B.name}: ${b.rows.slice(0, 4).map((r) => `${pc(r.share)} ${aimLabel(r.aim)}`).join(', ')} (${b.riders})`);
    say(share > 0.2, `the second lift carries ${pc(share)} of those who ride up that way`);
    let overlap = 0;
    for (const r of a.rows) overlap += Math.min(r.share, b.rows.find((x) => x.aim.key === r.aim.key)?.share ?? 0);
    // (the two top stations stand some way apart, and each feeds the run nearest it more: the places are the same, the shares need not be)
    say(overlap > 0.4, `and to the same places: ${pc(overlap)} of the two cards is in common`);
    const top = a1.rows.filter((r) => r.aim.kind !== 'home' && r.share >= 0.15);
    say(top.length > 0 && top.every((r) => (b.rows.find((x) => x.aim.key === r.aim.key)?.share ?? 0) >= 0.05), `every place the first lift led to (${top.map((r) => aimLabel(r.aim)).join(', ')}) is on the second one's card, with ${top.map((r) => pc(b.rows.find((x) => x.aim.key === r.aim.key)?.share ?? 0)).join(', ')} of its riders`);
    const now = was ? hardToReach(two.day).find((h) => h.aim.key === was.aim.key) : undefined;
    const t2 = was ? two.day.aims.get(was.aim.key) : undefined;
    say(!was || !now || now.queue < was.queue * 0.7, was ? `${aimLabel(was.aim)} is ${now ? `easier to reach: ${Math.round(now.queue)} s in queues on the way, from ${Math.round(was.queue)}` : `off the hard-to-reach list (${t2 && t2.rode ? Math.round(t2.queued / t2.rode) : 0} s in queues on the way, from ${Math.round(was.queue)})`}` : 'nothing was hard to reach to begin with');
    say(!was || !t2 || (t2.lifts.get(A.id) ?? 0) < t2.rode * 0.9, was && t2 ? `and no longer reached by one lift alone: ${pc((t2.lifts.get(A.id) ?? 0) / Math.max(1, t2.rode))} by the ${A.name}, ${pc((t2.lifts.get(B.id) ?? 0) / Math.max(1, t2.rode))} by the ${B.name}` : '–');
  }
  if (C) {
    const c = liftAims(two.day, C.id);
    const g = liftGoing({ day: two.day, when: 'today' }, C.id);
    if (c.riders) note(`${C.name} (${Math.round(C.length)} m): ${c.rows.map((r) => `${r.n} ${aimLabel(r.aim)}`).join(', ')}; at its top: ${s.people.net.nodes[s.people.net.stationNode(C, C.stations.length - 1)].out.map((e) => `${e.kind}${e.run ? ` ${e.run.name}` : ''}${e.lift ? ` ${e.lift.name}` : ''} ${Math.round(e.length)} m`).join(', ')}`);
    say(c.riders === 0 && g.rows.length === 0 && /Nobody rode it to get anywhere/.test(g.foot), `a lift that leads nowhere wanted says so: "${g.foot}"`);
    say(!wishLines(two.day, resort).lines.some((l) => C!.stations.some((st) => Math.hypot(st.x - l.ax, st.z - l.az) < 1)), 'no line on the map starts at it');
    say(wishAt({ day: two.day, when: 'today' }, resort, C.stations[0].x, C.stations[0].z).includes('nobody has ridden it'), 'and pointing at its station says nobody rode it to anywhere');
  }
  void hut;
}

console.log('— summer: a view at the end of a path —');
{
  const { resort, s } = fresh();
  const A = resort.lifts.find((l) => l.type !== 'drag') ?? main(resort);
  const top = A.stations[A.stations.length - 1];
  s.jumpToSummer();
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
  if (!best) note('(no place with a fine view within 700 m of the top station on this mountain)');
  else {
    const trail = resort.addTrail(best.plan, { name: 'Aussichtsweg' });
    const { day, log, seen } = watchDay(s);
    const view = [...day.aims.values()].find((t) => t.aim.kind === 'view');
    const a = liftAims(day, A.id);
    note(`${A.name} in summer: ${a.rows.slice(0, 5).map((r) => `${pc(r.share)} ${aimLabel(r.aim)}`).join(', ')} (${a.riders})`);
    say(!!view && view.rode > 0, `the view at the end of ${trail.name} is a place people ride up for: ${view?.came ?? 0} stood there, ${view?.rode ?? 0} of them counted to a lift`);
    say(!!view && a.rows.some((r) => r.aim.key === view.aim.key), `and it is on the ${A.name}'s card`);
    let bad = 0;
    for (const j of log) {
      if (!j.key.startsWith('view')) continue;
      const w = seen.get(j.guest);
      if (!w || !w.events.some((e) => e.key === 'view') || !j.lifts.every((id) => w.rides.some((r) => r.lift === id))) bad++;
    }
    say(bad === 0, `every one of those journeys is a guest seen to ride the lift and to stand at the view (${bad} are not)`);
    const rows = goingRows(day, A.id);
    say(!a.riders || rows.reduce((t, r) => t + r.pct, 0) === 100, 'the summer card adds up to 100 % too');
  }
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
