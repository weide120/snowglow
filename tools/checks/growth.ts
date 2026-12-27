import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort, LiftPlan, RunPlan } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { LiftTypeId } from '../../src/sim/liftTypes';

// Does building pay? A player who invests sensibly over three years, against one who does nothing.
const seeds = (process.argv[2] ?? '7').split(',').map(Number);
const years = Number(process.argv[3] ?? 3);
const k = (v: number) => `${Math.round(v / 1000)}k`;

for (const seed of seeds) {
  for (const active of [false, true]) {
    const world = generateWorld(seed);
    const resort = new Resort(world, scatterWorld(world).forestDensity);
    resort.buildStarter();
    const s = new Session(resort, seed);
    s.fitFleet();
    const eco = s.economy;
    const log: string[] = [];
    s.news = (t) => {
      if (t.startsWith('Goal') || t.includes('is over') || t.includes('bank') || t.includes('overdraft')) log.push(`d${s.clock.day} ${t}`);
    };
    s.clock.speed = 1;
    const hstat = new Map<string, number>();
    const bump = (key: string): void => void hstat.set(key, (hstat.get(key) ?? 0) + 1);
    {
      const p = s.people as any;
      const think0 = p.think.bind(p);
      p.think = (g: any, kind: string, sub: string) => {
        if (kind === 'hungry' && s.clock.day === 12) {
          const net = p.net;
          const far = net?.food?.[g.skill]?.[g.node] ?? Infinity;
          const occ = resort.buildings.map((bb) => `${Math.round(((p.eating.get(bb.id) ?? 0) / 110) * 100)}`).join('/');
          bump(`hour ${Math.floor(s.clock.hour * 2) / 2}`);
          bump(`food ${isFinite(far) ? Math.round(far / 240) * 30 + ' min away' : 'unreachable'}`);
          bump(`state ${g.state} sub ${sub}`);
          bump(`skill ${g.skill}`);
          bump(`budget<15 ${g.budget < 15}`);
          if (Math.random() < 0.02) bump(`sample occ(places) ${resort.buildings.map((bb) => p.eating.get(bb.id) ?? 0).join('/')} at ${s.clock.hour.toFixed(1)}`);
        }
        return think0(g, kind, sub);
      };
    }
    const spend = (what: string, cost: number): boolean => {
      if (!eco.canAfford(cost)) {
        log.push(`d${s.clock.day} cannot afford ${what} (${k(cost)}; cash ${k(eco.cash)})`);
        return false;
      }
      eco.build(cost);
      log.push(`d${s.clock.day} built ${what} for ${k(cost)} (cash now ${k(eco.cash)})`);
      return true;
    };
    const hutBy = (kind: 'kiosk' | 'hut', runIndex: number, frac: number): void => {
      const run = resort.runs[runIndex];
      if (!run) return;
      const k0 = Math.floor(run.count * frac);
      for (let d = 0; d < run.count; d++) {
        for (const kk of [k0 + d, k0 - d]) {
          if (kk < 2 || kk >= run.count - 2) continue;
          for (const off of [run.width * 0.5 + 14, -(run.width * 0.5 + 14), run.width * 0.5 + 22, -(run.width * 0.5 + 22)]) {
            const dx = run.line[kk * 3 + 3] - run.line[kk * 3];
            const dz = run.line[kk * 3 + 5] - run.line[kk * 3 + 2];
            const l = Math.hypot(dx, dz) || 1;
            const p = resort.planBuilding(kind, run.line[kk * 3] - (dz / l) * off, run.line[kk * 3 + 2] + (dx / l) * off);
            if (!p.issues.length) {
              if (spend(`${kind} by ${run.name}`, p.cost)) resort.addBuilding(p);
              return;
            }
          }
        }
      }
      log.push(`d${s.clock.day} no place found for a ${kind}`);
    };
    const runsFor = (base: { x: number; z: number }, top: { x: number; z: number }): RunPlan[] => {
      const len = Math.hypot(top.x - base.x, top.z - base.z);
      const nx = -(top.z - base.z) / len;
      const nz = (top.x - base.x) / len;
      // every bend that can be built, then the two easiest that are not the same run twice
      const all: { rp: RunPlan; bend: number }[] = [];
      for (const bend of [120, -120, 220, -220, 340, -340, 480, -480, 640, -640, 820, -820]) {
        const sg = Math.sign(bend);
        const pts = [
          top.x + nx * 40 * sg, top.z + nz * 40 * sg,
          top.x * 0.7 + base.x * 0.3 + nx * bend, top.z * 0.7 + base.z * 0.3 + nz * bend,
          top.x * 0.35 + base.x * 0.65 + nx * bend, top.z * 0.35 + base.z * 0.65 + nz * bend,
          base.x + nx * 45 * sg, base.z + nz * 45 * sg,
        ];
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
    /** A lift from the top of the first one further up the mountain, with two runs back down beside it. */
    const secondLift = (type: LiftTypeId): boolean => {
      const first = resort.lifts[0];
      const ux = (first.top.x - first.base.x) / first.length;
      const uz = (first.top.z - first.base.z) / first.length;
      let pick: { lift: LiftPlan; runs: RunPlan[]; rise: number } | null = null;
      let seen = 0;
      for (const len of [1000, 800, 1200, 1400, 650]) {
        for (const turn of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1, 1.4, -1.4]) {
          const c = Math.cos(turn);
          const sn = Math.sin(turn);
          const dx = ux * c - uz * sn;
          const dz = ux * sn + uz * c;
          // from beside the first lift's top station, or from the village beside its valley station
          for (const [from, side] of [[first.top, 50], [first.top, -50], [first.base, 160], [first.base, -160], [first.base, 320], [first.base, -320]] as [{ x: number; z: number }, number][]) {
            const bx = from.x - uz * side + dx * 30;
            const bz = from.z + ux * side + dz * 30;
            const tx = bx + dx * len;
            const tz = bz + dz * len;
            const rise = world.heightAt(tx, tz) - world.heightAt(bx, bz);
            if (rise < 160 || rise / len > 0.4) continue;
            const p = resort.planLift(type, [{ x: bx, z: bz }, { x: tx, z: tz }]);
            if (p.issues.length) continue;
            seen++;
            const runs = runsFor({ x: bx, z: bz }, { x: tx, z: tz });
            if (runs.length < 2) continue;
            // easy runs are worth more than height: most skiers are not experts
            const score = (r: RunPlan[]) => r.reduce((t, x) => t + (x.cls <= 2 ? 3 - Math.abs(x.cls - 1.5) : 0.5) * x.length, 0);
            if (!pick || score(runs) > score(pick.runs)) pick = { lift: p, runs, rise };
          }
        }
      }
      if (!pick) {
        log.push(`d${s.clock.day} no line with two runs found for a second lift (${seen} lines could be built)`);
        return false;
      }
      if (!eco.canAfford(pick.lift.cost + pick.runs.reduce((a, r) => a + r.cost, 0))) {
        log.push(`d${s.clock.day} cannot afford lift and runs (${k(pick.lift.cost)}; cash ${k(eco.cash)})`);
        return false;
      }
      spend(`${type} (${Math.round(pick.lift.length)} m, rise ${Math.round(pick.rise)} m)`, pick.lift.cost);
      resort.addLift(pick.lift);
      for (const rp of pick.runs) {
        // planned before the lift stood: plan again now that it does
        const again = resort.planRun(rp.points, 36);
        if (again.issues.length) {
          log.push(`d${s.clock.day} run refused once the lift stood: ${again.issues[0]}`);
          continue;
        }
        if (spend(`run (${['green', 'blue', 'red', 'black'][again.cls]}, ${Math.round(again.length)} m)`, again.cost)) resort.addRun(again);
      }
      return true;
    };

    let liftDone = false;
    let acted = 0;
    let said = 0;
    const totalDays = years * 40;
    let d = 0;
    const seasonTotals: string[] = [];
    while (d < totalDays) {
      if (active && acted !== s.clock.day && s.clock.hour > 8.1) {
        acted = s.clock.day;
        const day = s.clock.day;
        // the price follows what a day here is worth
        if (s.clock.winter) eco.passPrice = Math.round(eco.dayValue * 0.83);
        if (day === 1 && !resort.buildings.length) {
          hutBy('hut', 1, 0.45);
          hutBy('kiosk', 0, 0.1);
          eco.rental = true;
        }
        if (day === 2 && !resort.runs[1].cannons) {
          const c = resort.cannonCost(resort.runs[1]);
          if (spend('cannons on the valley run', c)) resort.setRunCannons(resort.runs[1].id, { fitted: true, on: true });
        }
        // the second lift as soon as the bank and the till allow it, in winter
        if (!liftDone && s.clock.winter && day > 2 && day % 4 === 1) {
          const want = 520_000;
          if (eco.cash + eco.borrowRoom > want + 80_000) {
            if (eco.cash < want + 60_000) {
              const need = Math.min(eco.borrowRoom, Math.ceil((want + 80_000 - eco.cash) / 10_000) * 10_000);
              if (need > 0 && eco.borrow(need, 5)) log.push(`d${day} borrowed ${k(need)}`);
            }
            liftDone = secondLift('chair4');
            if (liftDone) {
              s.fitFleet();
              hutBy('kiosk', resort.runs.length - 1, 0.5);
            }
          }
        }
      }
      if ((s.clock.day === 12 || s.clock.day === 44) && said !== s.clock.day && s.clock.hour > 15.5) {
        said = s.clock.day;
        const p = s.people;
        log.push(`d${s.clock.day} 15:30 — on the mountain ${p.guests.length}, expected ${Math.round(p.expected)}, demand ${p.demand.map((x) => Math.round(x)).join('/')}, repute ${p.repute.toFixed(2)}, pull ${p.pull.toFixed(2)}, price ${eco.passPrice} of worth ${eco.dayValue.toFixed(1)}, acceptance ${eco.acceptance().toFixed(2)}`);
        log.push(`   lifts: ${resort.lifts.map((l) => { const lr = p.lifts.get(l.id)!; return `${l.name} ${l.type} rides ${lr.ridesToday} wait ${lr.waitN ? Math.round(lr.waitSum / lr.waitN) : 0}s`; }).join(' | ')}`);
        log.push(`   runs: ${resort.runs.map((r) => `${r.name} ${['g', 'b', 'r', 'k'][r.cls]} ${Math.round(r.length)}m ×${p.runToday.get(r.id) ?? 0} surf ${r.surface.toFixed(2)}`).join(' | ')}`);
        if (process.env.NET) {
          const net = p.net;
          for (const r of resort.runs) {
            const a = net.nodes[net.runNode(r, false)];
            const z = net.nodes[net.runNode(r, true)];
            log.push(`      ${r.name}: starts at node ${a.id} (${Math.round(a.x)}, ${Math.round(a.z)}), ends at node ${z.id}; stretches ${net.edges.filter((e) => e.run === r).map((e) => `${e.from}→${e.to} cls ${e.cls} ahead ${e.ahead}${e.shut ? ' SHUT' : ''} thin ${e.thin.toFixed(2)} ${Math.round(e.length)} m`).join(', ')}`);
          }
          for (const l of resort.lifts) {
            const t = net.nodes[net.stationNode(l, l.stations.length - 1)];
            log.push(`      top of ${l.name} is node ${t.id} (${Math.round(t.x)}, ${Math.round(t.z)}): ${t.out.map((e) => `${e.kind} → ${e.to} (${Math.round(e.length)} m)`).join('; ')}`);
          }
        }
        log.push(`   food: ${resort.buildings.map((b) => `${b.name} ${eco.sales.get(b.id)?.n ?? 0} meals €${Math.round(eco.sales.get(b.id)?.income ?? 0)}`).join(' | ') || 'none'}; today's books so far: ${Object.entries(eco.today.inc).map(([n, v]) => `${n} ${Math.round(v)}`).join(', ')}`);
        log.push(`   said: ${p.topThoughts(9).map((t) => `${t.count}× ${t.text}`).join(' | ')}`);
        log.push(`   hungry: ${[...hstat.entries()].sort().map(([k2, v]) => `${k2}: ${v}`).join(' | ')}`);
      }
      if (s.step(1).newDay) {
        d++;
        const g = s.goals;
        const last = g.seasons[g.seasons.length - 1];
        if (last && seasonTotals.length < g.seasons.length) seasonTotals.push(`${last.winter ? 'W' : 'S'}${last.year}: ${last.visitors} visitors (best ${last.best}), ${last.profit >= 0 ? '+' : ''}${k(last.profit)}, mood ${Math.round(last.mood)}`);
      }
    }
    console.log(`\n=== seed ${seed}, ${active ? 'ACTIVE' : 'passive'} player, ${years} years: cash ${k(eco.cash)}, debt ${k(eco.loans.reduce((a, l) => a + l.principal, 0))}, goals ${s.goals.count} (${s.goals.standing}), groomers ${eco.groomers}, pistes ${s.goals.km.toFixed(1)} km, rating ${Math.round(s.people.rating)}`);
    for (const t of seasonTotals) console.log('   ' + t);
    for (const l of log) if (active || l.includes('15:30') || l.startsWith('d12    ') || l.startsWith('d44    ') || l.includes('   lifts') || l.includes('   runs') || l.includes('   said') || l.includes('   food') || l.includes('   hungry')) console.log('   · ' + l);
  }
}
