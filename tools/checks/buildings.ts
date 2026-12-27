import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, BuildingKind, BuildingPlan, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { sumOf } from '../../src/sim/economy';
import { buildNetwork, solveNetwork } from '../../src/sim/network';

// The buildings beyond huts and hotels: does each one do its job, and what does it earn or save?
const seed = Number(process.argv[2] ?? 7);
const days = Number(process.argv[3] ?? 4);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

/** The first place a building of this kind can stand, looking outward from a point. */
const spot = (resort: Resort, kind: BuildingKind, cx: number, cz: number, reach = 900): BuildingPlan | null => {
  for (let r = 0; r <= reach; r += 30) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / 30));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const p = resort.planBuilding(kind, cx + Math.cos(a) * r, cz + Math.sin(a) * r);
      if (!p.issues.length) return p;
    }
  }
  return null;
};

const fresh = () => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  return { resort, s };
};

const play = (s: Session, n: number, evening?: (s: Session) => void) => {
  let d = 0;
  let hurt = 0;
  let slow = 0;
  const places = new Map<string, { n: number; minutes: number }>();
  const before = s.people.onHurt;
  s.people.onHurt = (g, minutes, wasSlow, where) => {
    hurt++;
    if (wasSlow) slow++;
    const at = places.get(where) ?? { n: 0, minutes: 0 };
    at.n++;
    at.minutes += minutes;
    places.set(where, at);
    before?.(g, minutes, wasSlow, where);
  };
  const start = s.economy.days.length;
  let seen = -1;
  while (d < n) {
    // the day's counts are read once, just after the lifts close
    if (evening && s.clock.hour > 16.6 && s.clock.day !== seen) {
      seen = s.clock.day;
      evening(s);
    }
    if (s.step(1).newDay) d++;
  }
  s.people.onHurt = before;
  const books = s.economy.days.slice(start);
  const row = (k: string, side: 'inc' | 'cost') => Math.round(books.reduce((a, b) => a + ((b[side] as Record<string, number>)[k] ?? 0), 0) / n);
  const profit = Math.round(books.reduce((a, b) => a + sumOf(b.inc) - (b.inc.grants ?? 0) - sumOf(b.cost), 0) / n);
  const visitors = Math.round(books.reduce((a, b) => a + b.visitors, 0) / n);
  const where = [...places].map(([k, v]) => `${k} ${v.n} (${(v.minutes / v.n).toFixed(0)} min)`).join(', ');
  return { row, profit, visitors, hurt, slow, where };
};

// 1. where things stand before anything is built
{
  const { resort, s } = fresh();
  const far = resort.slowestRescue();
  console.log(`mountain ${seed}: the patrol's longest way is ${far.minutes.toFixed(1)} min, to ${far.run?.name}; the snowcats lose ${resort.groomTravel().toFixed(2)} ha a night to driving (${resort.runs.map((r) => `${r.name} ×${resort.groomFactor(r).toFixed(2)}`).join(', ')})`);
  const base = play(s, days);
  console.log(`as founded, a day: ${base.visitors} visitors, profit ${base.profit}; upkeep ${base.row('upkeep', 'cost')}, incidents ${base.row('incident', 'cost')}; hurt over ${days} days ${base.hurt} (${base.slow} by helicopter)`);
}

// 2. every kind finds somewhere to stand
{
  const { resort } = fresh();
  const v = world.village;
  const chair = resort.lifts.find((l) => l.type !== 'drag')!;
  for (const kind of Object.keys(BUILDING_TYPES) as BuildingKind[]) {
    const up = kind === 'view' || kind === 'restaurant' || kind === 'patrol' || kind === 'garage';
    const p = up ? spot(resort, kind, chair.top.x, chair.top.z, 400) : spot(resort, kind, v.x, v.z);
    if (!p) {
      const why = resort.planBuilding(kind, up ? chair.top.x + 60 : v.x + v.r + 60, up ? chair.top.z : v.z).issues;
      console.log(`   ${kind}: nowhere found (${why.join('; ')})`);
      continue;
    }
    const b = resort.addBuilding(p);
    console.log(`   ${kind}: ${b.name}, ${Math.round(Math.hypot(b.x - v.x, b.z - v.z))} m from the village at ${Math.round(b.y)} m${p.notes.length ? ` · ${p.notes.join(' · ')}` : ''}`);
  }
}

// 3. a village with beds, with and without things to do
for (const fun of [false, true]) {
  const { resort, s } = fresh();
  const v = world.village;
  const kinds: BuildingKind[] = fun ? ['guesthouse', 'hotel', 'apres', 'rink', 'spa'] : ['guesthouse', 'hotel'];
  let spent = 0;
  for (const kind of kinds) {
    const p = spot(resort, kind, v.x, v.z);
    if (!p) continue;
    resort.addBuilding(p);
    spent += p.cost;
  }
  const r = play(s, days);
  const eco = s.economy;
  const each = resort.buildings
    .map((b) => {
      const n = eco.nights.get(b.id) ?? eco.visits.get(b.id);
      return `${b.name} ${n ? `${n.n} for ${Math.round(n.income)}` : '–'}`;
    })
    .join(', ');
  console.log(`${fun ? 'beds, a bar, a rink and baths' : 'beds only'} (€ ${Math.round(spent / 1000)}k): a day ${r.visitors} visitors, profit ${r.profit}; lodging ${r.row('beds', 'inc')} − ${r.row('bedcost', 'cost')}, fun ${r.row('fun', 'inc')} − ${r.row('funcost', 'cost')}; last day: ${each}`);
}

// 4. a workshop
{
  const { resort, s } = fresh();
  const p = spot(resort, 'workshop', world.village.x, world.village.z);
  if (p) resort.addBuilding(p);
  const r = play(s, 2);
  console.log(`with a workshop: upkeep ${r.row('upkeep', 'cost')} a day, its crew ${r.row('service', 'cost')}`);
}

// 5. a bar at the foot of the chair, where people come down at the end of the day
{
  const { resort, s } = fresh();
  const chair = resort.lifts.find((l) => l.type !== 'drag')!;
  const p = spot(resort, 'apres', chair.base.x, chair.base.z, 250);
  if (p) {
    const b = resort.addBuilding(p);
    let most = 0;
    let drinks = 0;
    const meal = s.people.onMeal;
    s.people.onMeal = (g, at) => {
      if (at === b) drinks++;
      return meal ? meal(g, at) : 0;
    };
    const tick = s.step.bind(s);
    let d = 0;
    const start = s.economy.days.length;
    while (d < days) {
      if (tick(1).newDay) d++;
      most = Math.max(most, s.people.eating.get(b.id) ?? 0);
    }
    const books = s.economy.days.slice(start);
    const avg = (f: (x: (typeof books)[number]) => number) => Math.round(books.reduce((a, x) => a + f(x), 0) / days);
    console.log(`a bar ${Math.round(Math.hypot(b.x - chair.base.x, b.z - chair.base.z))} m from the foot of ${chair.name}: ${Math.round(drinks / days)} drinks a day of ${avg((x) => x.visitors)} visitors, most at the tables at once ${most} of ${BUILDING_TYPES.apres.places}; takes ${avg((x) => x.inc.fun ?? 0)}, costs ${avg((x) => x.cost.funcost ?? 0)}; profit ${avg((x) => sumOf(x.inc) - (x.inc.grants ?? 0) - sumOf(x.cost))}`);
  } else console.log('no place for a bar by the chair');
}

// 6. a second lift above the first: far from the village for the patrol and for the snowcats
{
  const build = () => {
    const { resort, s } = fresh();
    const first = resort.lifts.find((l) => l.type !== 'drag')!;
    const ux = (first.top.x - first.base.x) / first.length;
    const uz = (first.top.z - first.base.z) / first.length;
    let best: { lift: ReturnType<Resort['planLift']>; runs: ReturnType<Resort['planRun']>[] } | null = null;
    for (const len of [1300, 1100, 900, 1500]) {
      for (const turn of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2]) {
        const dx = ux * Math.cos(turn) - uz * Math.sin(turn);
        const dz = ux * Math.sin(turn) + uz * Math.cos(turn);
        for (const side of [50, -50]) {
          const bx = first.top.x - uz * side + dx * 30;
          const bz = first.top.z + ux * side + dz * 30;
          const tx = bx + dx * len;
          const tz = bz + dz * len;
          const rise = world.heightAt(tx, tz) - world.heightAt(bx, bz);
          if (rise < 200 || rise / len > 0.4) continue;
          const lp = resort.planLift('chair4', [{ x: bx, z: bz }, { x: tx, z: tz }]);
          if (lp.issues.length) continue;
          const nx = -dz;
          const nz = dx;
          const runs: ReturnType<Resort['planRun']>[] = [];
          for (const bend of [140, -140, 260, -260, 400, -400]) {
            const sg = Math.sign(bend);
            const rp = resort.planRun([tx + nx * 40 * sg, tz + nz * 40 * sg, tx * 0.7 + bx * 0.3 + nx * bend, tz * 0.7 + bz * 0.3 + nz * bend, tx * 0.35 + bx * 0.65 + nx * bend, tz * 0.35 + bz * 0.65 + nz * bend, bx + nx * 45 * sg, bz + nz * 45 * sg], 40);
            if (!rp.issues.length && rp.cls <= 2 && !runs.some((r) => Math.sign(r.points[2] - tx) === Math.sign(rp.points[2] - tx) && Math.abs(r.length - rp.length) < 60)) runs.push(rp);
          }
          if (runs.length >= 2 && (!best || runs.length > best.runs.length)) best = { lift: lp, runs: runs.slice(0, 3) };
        }
      }
    }
    if (!best) return null;
    const lift = resort.addLift(best.lift);
    for (const rp of best.runs) {
      const again = resort.planRun(rp.points, 40);
      if (!again.issues.length) resort.addRun(again);
    }
    s.fitFleet();
    return { resort, s, lift };
  };
  const a = build();
  if (!a) console.log('no second lift could be built on this mountain');
  else {
    const far = a.resort.slowestRescue();
    const plan0 = a.s.grooming.plan();
    console.log(`with ${a.lift.name} above the first lift (top ${Math.round(a.lift.top.y)} m, ${a.resort.runs.length} runs): the patrol's longest way ${far.minutes.toFixed(1)} min to ${far.run?.name}; grooming ${plan0.wanted.toFixed(1)} ha of which ${plan0.travel.toFixed(1)} driving (${a.resort.runs.map((r) => `×${a.resort.groomFactor(r).toFixed(2)}`).join(' ')}), fleet ${a.s.economy.groomers}`);
    {
      // how the upper lift hangs on the lower one: can people get to it, and at what grade?
      const net = buildNetwork(a.resort);
      solveNetwork(net);
      const first = a.resort.lifts.find((l) => l.type !== 'drag')!;
      const top = net.nodes[net.stationNode(first, first.stations.length - 1)];
      const foot = net.nodes[net.stationNode(a.lift, 0)];
      const peak = net.nodes[net.stationNode(a.lift, a.lift.stations.length - 1)];
      const show = (n: typeof top) => n.out.map((e) => `${e.kind}${e.run ? ` ${e.run.name} cls ${e.cls}` : ''}${e.lift ? ` ${e.lift.name}` : ''} → ${e.to} (${Math.round(e.length)} m, ${Math.round(e.time)} s)`).join('; ');
      console.log(`   top of ${first.name} is node ${top.id}: ${show(top)}`);
      console.log(`   foot of ${a.lift.name} is node ${foot.id} (entry grade ${net.entry[foot.id]}, way home grade ${net.ease[foot.id]}): ${show(foot)}`);
      console.log(`   its top is node ${peak.id} (way home grade ${net.ease[peak.id]}): ${show(peak)}`);
      const walkTo = peak.out.find((e) => e.kind === 'walk');
      if (walkTo) console.log(`   run stretches from node ${walkTo.to}: ${net.nodes[walkTo.to].out.map((e) => `${e.kind}${e.run ? ` ${e.run.name} cls ${e.cls} ahead ${e.ahead} ${Math.round(e.length)} m by ${e.by?.map((t) => Math.round(t)).join('/')}` : ''} → ${e.to}`).join('; ')}; appeal at the top by level ${net.appeal.map((ap) => ap[peak.id].toFixed(2)).join(' / ')}`);
      console.log(`   lower runs: ${top.out.map((e) => net.nodes[e.to].out.filter((x) => x.kind === 'run').map((x) => `${x.run!.name} cls ${x.cls} ahead ${x.ahead} ${Math.round(x.length)} m by ${x.by?.map((t) => Math.round(t)).join('/')} → ${x.to} (appeal there ${net.appeal.map((ap) => ap[x.to].toFixed(2)).join(' / ')})`).join('; ')).join(' | ')}`);
      console.log(`   upper runs: ${a.resort.runs.slice(3).map((r) => `${r.name} cls ${r.cls}, ${Math.round(r.length)} m`).join('; ')}`);
    }
    for (const [withStation, boost] of [[false, 1], [true, 1], [false, 6], [true, 6]] as [boolean, number][]) {
      if (process.argv[4] === 'net') {
        // one day, watched: who rides which lift
        const rides = new Map<string, number>();
        const skills = [0, 0, 0, 0];
        // what people standing at the top of the first lift decide to do, by level
        const P = a.s.people as unknown as { route(g: { node: number; skill: number }, node: number, then: { kind: string; run: { name: string } | null; lift: { name: string } | null } | null): void; net: typeof a.s.people.net };
        const tally = new Map<string, number[]>();
        const people = new Set<object>();
        const route = P.route.bind(P);
        P.route = (g, node, then) => {
          const f0 = a.resort.lifts.find((l) => l.type !== 'drag')!;
          if (then && g.node === P.net.stationNode(f0, f0.stations.length - 1)) {
            const key = then.run?.name ?? then.lift?.name ?? then.kind;
            const row = tally.get(key) ?? [0, 0, 0, 0];
            row[g.skill]++;
            tally.set(key, row);
            if (!people.has(g)) {
              people.add(g);
              skills[g.skill]++;
            }
          }
          route(g, node, then);
        };
        play(a.s, 1, (ss) => {
          for (const lr of ss.people.lifts.values()) rides.set(lr.lift.name, lr.ridesToday);
        });
        console.log(`   choices at the top of the first lift, by level: ${[...tally].map(([k, v]) => `${k} ${v.join('/')}`).join('; ')}`);
        console.log(`   rides on the day: ${[...rides].map(([k, v]) => `${k} ${v}`).join(', ')}; people who stood at the top of the first lift, by level ${skills.join(' / ')}`);
        const net2 = a.s.people.net;
        const first = a.resort.lifts.find((l) => l.type !== 'drag')!;
        const top = net2.stationNode(first, first.stations.length - 1);
        const foot = net2.stationNode(a.lift, 0);
        console.log(`   appeal by skill at the top of ${first.name}: ${net2.appeal.map((ap) => ap[top].toFixed(2)).join(' / ')}; at the foot of ${a.lift.name}: ${net2.appeal.map((ap) => ap[foot].toFixed(2)).join(' / ')}; at the start of the lower runs: ${net2.nodes[top].out.filter((e) => e.to !== foot).map((e) => net2.appeal.map((ap) => ap[e.to].toFixed(2)).join(' / ')).join(' ; ')}`);
        break;
      }
      const b = build()!;
      b.s.people.accidents = boost;
      if (withStation) {
        const p = spot(b.resort, 'patrol', b.lift.top.x, b.lift.top.z, 300);
        const g = spot(b.resort, 'garage', b.lift.base.x, b.lift.base.z, 400);
        if (p) b.resort.addBuilding(p);
        if (g) b.resort.addBuilding(g);
        b.s.fitFleet();
        const plan = b.s.grooming.plan();
        console.log(`   with ${p ? 'a rescue station at the top' : 'NO PLACE for a rescue station'} and ${g ? 'a garage at its foot' : 'NO PLACE for a garage'}: longest way ${b.resort.slowestRescue().minutes.toFixed(1)} min; grooming ${plan.wanted.toFixed(1)} ha of which ${plan.travel.toFixed(1)} driving, fleet ${b.s.economy.groomers}, a night ${Math.round(plan.cost)}`);
      } else console.log(`   without: a night's grooming ${Math.round(b.s.grooming.plan().cost)}`);
      const used = new Map<number, number>();
      const r = play(b.s, days, (ss) => {
        for (const [id, n] of ss.people.runToday) used.set(id, (used.get(id) ?? 0) + n);
      });
      console.log(`   ${withStation ? 'with' : 'without'}, accidents ×${boost}: ${r.hurt} hurt in ${days} days, ${r.slow} by helicopter; incidents ${r.row('incident', 'cost')} a day, rescue crews ${r.row('service', 'cost')}, grooming ${r.row('grooming', 'cost')}; ${r.visitors} visitors, profit ${r.profit}`);
      if (boost > 1) console.log(`      where: ${r.where}; skied: ${b.resort.runs.map((x) => `${x.name} ${used.get(x.id) ?? 0}`).join(', ')}`);
    }
  }
}
