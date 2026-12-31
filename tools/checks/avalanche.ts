import { generateWorld, shapeOf } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { BLAST_AGAIN, DANGER_WORDS, blastRound } from '../../src/sim/avalanche';
import { YEAR_DAYS, WINTER_DAYS } from '../../src/sim/clock';

// Avalanches: the paths a mountain has, how the danger goes through a winter, and what blasting changes.
const seeds = (process.argv[2] ?? '7').split(',').map(Number);
const winters = Number(process.argv[3] ?? 2);
for (const seed of seeds) {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const av = resort.avalanches;
  av.refresh(resort);
  const v = world.village.y;
  const band = (y: number) => Math.floor((y - v) / 250);
  const bands = new Map<number, number>();
  for (const p of av.paths) bands.set(band(p.y), (bands.get(band(p.y)) ?? 0) + 1);
  const len = (p: (typeof av.paths)[number], s: number) => p.reach[s] * 16;
  const mean = (f: (p: (typeof av.paths)[number]) => number) => (av.paths.length ? av.paths.reduce((a, p) => a + f(p), 0) / av.paths.length : 0);
  console.log(`\n=== seed ${seed} (${shapeOf(seed)}): ${av.paths.length} paths; by height above the village ${[...bands].sort((a, b) => a[0] - b[0]).map(([b, n]) => `${b * 250}–${b * 250 + 250} m: ${n}`).join(', ')}`);
  console.log(`   start zones ${mean((p) => p.area).toFixed(1)} ha on average, ${mean((p) => Math.atan(p.steep) * 57.3).toFixed(0)}° steep, drift ${mean((p) => p.drift).toFixed(2)}; slides run ${[1, 2, 3, 4].map((s) => `${Math.round(mean((p) => len(p, s)))} m`).join(' / ')} (size 1 / 2 / 3 / 4), the longest ${Math.max(...av.paths.map((p) => len(p, 4)))} m`);
  const threat = av.paths.filter((p) => p.minSize <= 4);
  console.log(`   over the starter resort: ${threat.length ? threat.map((p) => `${p.name} (size ${p.minSize}+: ${[...p.runs.map((r) => r.run.name), ...p.lifts.map((l) => l.lift.name), ...p.buildings.map((b) => b.building.name)].join(', ')})`).join('; ') : 'none'}`);
  const near = av.paths.map((p) => ({ p, d: Math.hypot(p.line[(p.count - 1) * 3] - resort.lifts[0].top.x, p.line[(p.count - 1) * 3 + 2] - resort.lifts[0].top.z) })).sort((a, b) => a.d - b.d).slice(0, 4);
  console.log(`   nearest to the top of ${resort.lifts[0].name}: ${near.map((n) => `${n.p.name} ends ${Math.round(n.d)} m away (${n.p.area.toFixed(1)} ha at ${Math.round(n.p.y)} m)`).join('; ')}`);

  // the weather alone, an hour at a time: how loaded do the paths get, how often do they go?
  for (const blast of [0, 3, 2]) {
    const s = new Session(resort, seed);
    const w = s.weather;
    const c = s.clock;
    c.speed = 1;
    av.reset();
    const days = [0, 0, 0, 0, 0, 0];
    const worst = [0, 0, 0, 0, 0, 0];
    const natural = [0, 0, 0, 0, 0];
    const shot = [0, 0, 0, 0];
    let shots = 0;
    let acc = 0;
    let peak = 0;
    let seenDay = 0;
    while (c.day <= winters * YEAR_DAYS) {
      const before = c.hour;
      c.step(60);
      let passed = c.hour - before;
      if (passed < 0) passed += 24;
      w.sample();
      w.step(passed);
      if (!c.winter) {
        if (c.dayOfYear === WINTER_DAYS) av.reset();
        continue;
      }
      acc += passed;
      if (acc >= 0.5) {
        for (const r of av.step(w, acc, c.day, c.hour)) natural[r.size]++;
        acc = 0;
      }
      // the team's rounds, as the game runs them: at dawn from the level set, every four hours after it from "high"
      const round = blastRound(before, c.hour);
      if (blast && round >= 0) {
        const from = round === 0 ? blast : Math.max(blast, BLAST_AGAIN);
        for (const p of av.paths) {
          if (av.level(w, p) < from) continue;
          const size = av.size(w, p, true);
          shots++;
          shot[size]++;
          av.released(p, size > 0);
        }
      }
      if (c.hour >= 12 && seenDay !== c.day) {
        seenDay = c.day;
        let top = 1;
        for (const p of av.paths) {
          const l = av.level(w, p);
          days[l]++;
          top = Math.max(top, l);
          peak = Math.max(peak, av.index(w, p));
        }
        worst[top]++;
      }
    }
    const all = days.reduce((a, b) => a + b, 0) || 1;
    console.log(`   ${winters} winters, ${blast ? `every path shot at dawn from "${DANGER_WORDS[blast]}" and on the later rounds` : 'left alone'}: path-days at noon ${[1, 2, 3, 4, 5].map((l) => `${DANGER_WORDS[l]} ${Math.round((days[l] / all) * 100)}%`).join(', ')}; the mountain's worst path on a day: ${[1, 2, 3, 4, 5].map((l) => `${DANGER_WORDS[l]} ${worst[l]}`).join(', ')} days; highest index ${peak.toFixed(1)}`);
    console.log(`      slides by themselves a winter: ${[1, 2, 3, 4].map((sz) => `size ${sz}: ${(natural[sz] / winters).toFixed(1)}`).join(', ')}${blast ? `; shots a winter ${Math.round(shots / winters)} (nothing came down ${Math.round(shot[0] / winters)}, size 1: ${Math.round(shot[1] / winters)}, 2: ${Math.round(shot[2] / winters)}, 3: ${Math.round(shot[3] / winters)})` : ''}`);
  }
}

// ── a lift into avalanche ground: what a winter does to it, with and without a blasting team ──
import { BuildingKind, BuildingPlan, LiftPlan, RunPlan } from '../../src/sim/resort';
import { sumOf } from '../../src/sim/economy';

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

for (const seed of seeds) {
  const world = generateWorld(seed);
  const density = scatterWorld(world).forestDensity;
  /** The starter resort and, above its first lift, the second lift and runs that lie under the most avalanche paths. */
  const build = (): { resort: Resort; s: Session; lift: string; under: number } | null => {
    const resort = new Resort(world, density);
    resort.buildStarter();
    const av = resort.avalanches;
    const first = resort.lifts.find((l) => l.type !== 'drag')!;
    const ux = (first.top.x - first.base.x) / first.length;
    const uz = (first.top.z - first.base.z) / first.length;
    let best: { lift: LiftPlan; runs: RunPlan[]; under: number } | null = null;
    for (const len of [1000, 1300, 800, 1600]) {
      for (const turn of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2, 1.5, -1.5]) {
        const dx = ux * Math.cos(turn) - uz * Math.sin(turn);
        const dz = ux * Math.sin(turn) + uz * Math.cos(turn);
        for (const side of [50, -50]) {
          const bx = first.top.x - uz * side + dx * 30;
          const bz = first.top.z + ux * side + dz * 30;
          const tx = bx + dx * len;
          const tz = bz + dz * len;
          const rise = world.heightAt(tx, tz) - world.heightAt(bx, bz);
          if (rise < 180 || rise / len > 0.42) continue;
          const lp = resort.planLift('chair4', [{ x: bx, z: bz }, { x: tx, z: tz }]);
          if (lp.issues.length) continue;
          const nx = -dz;
          const nz = dx;
          const runs: RunPlan[] = [];
          const names = new Set<string>();
          for (const bend of [140, -140, 260, -260, 400, -400]) {
            const sg = Math.sign(bend);
            const rp = resort.planRun([tx + nx * 40 * sg, tz + nz * 40 * sg, tx * 0.7 + bx * 0.3 + nx * bend, tz * 0.7 + bz * 0.3 + nz * bend, tx * 0.35 + bx * 0.65 + nx * bend, tz * 0.35 + bz * 0.65 + nz * bend, bx + nx * 45 * sg, bz + nz * 45 * sg], 40);
            if (rp.issues.length || rp.cls > 2 || runs.some((r) => Math.sign(r.points[2] - tx) === Math.sign(rp.points[2] - tx) && Math.abs(r.length - rp.length) < 60)) continue;
            runs.push(rp);
            for (let i = 0; i < rp.count; i += 4) for (const p of av.pathsAt(rp.line[i * 3], rp.line[i * 3 + 2], 20)) names.add(p.name);
          }
          if (runs.length >= 2 && (!best || names.size > best.under)) best = { lift: lp, runs: runs.slice(0, 3), under: names.size };
        }
      }
    }
    if (!best || !best.under) return null;
    const lift = resort.addLift(best.lift);
    for (const rp of best.runs) {
      const again = resort.planRun(rp.points, 40);
      if (!again.issues.length) resort.addRun(again);
    }
    const s = new Session(resort, seed);
    s.fitFleet();
    s.clock.speed = 1;
    return { resort, s, lift: lift.name, under: best.under };
  };
  const a = build();
  if (!a) {
    console.log(`\nseed ${seed}: no second lift above the first would lie under an avalanche path`);
    continue;
  }
  a.resort.avalanches.refresh(a.resort);
  console.log(`\nseed ${seed}: ${a.lift} above the first lift, ${a.resort.runs.length - 3} runs; over it: ${a.resort.avalanches.paths.filter((p) => p.minSize <= 4).map((p) => `${p.name} (${p.area.toFixed(1)} ha, reaches ${[...p.runs.map((r) => `${r.run.name} from size ${r.size}`), ...p.lifts.map((l) => `${l.lift.name} from size ${l.size}`)].join(', ')})`).join('; ')}`);
  for (const post of [0, 3, 2]) {
    const b = build()!;
    const av = b.resort.avalanches;
    if (post) {
      const first = b.resort.lifts.find((l) => l.type !== 'drag')!;
      const p = spot(b.resort, 'blast', first.top.x, first.top.z, 300);
      if (p) {
        b.resort.addBuilding(p);
        console.log(`   an avalanche post at the top of ${first.name}: ${p.notes.join(' · ')}`);
      } else console.log('   NO PLACE for an avalanche post');
      av.threshold = post;
    }
    const news: string[] = [];
    b.s.news = (t) => {
      if (/valanche|blasting|buried|repair|settled|cleared/.test(t)) news.push(`d${b.s.clock.day} ${b.s.clock.hour.toFixed(1)} ${t}`);
    };
    const slides = [0, 0, 0, 0, 0];
    let hits = 0;
    b.s.onSlide = (e) => {
      if (e.path.minSize <= 4) slides[e.size]++;
      if (e.hit) hits++;
    };
    let shutHours = 0;
    let d = 0;
    const start = b.s.economy.days.length;
    while (d < WINTER_DAYS) {
      const before = b.s.clock.hour;
      const tick = b.s.step(1);
      if (b.s.clock.open && av.closures.length) shutHours += Math.max(0, b.s.clock.hour - before);
      if (tick.newDay) d++;
    }
    const books = b.s.economy.days.slice(start);
    const row = (k: string) => Math.round(books.reduce((x, y) => x + (y.cost[k] ?? 0), 0));
    const profit = Math.round(books.reduce((x, y) => x + sumOf(y.inc) - (y.inc.grants ?? 0) - sumOf(y.cost), 0));
    const visitors = books.reduce((x, y) => x + y.visitors, 0);
    console.log(`   ${post ? `with a team shooting from "${DANGER_WORDS[post]}"` : 'without a team'}: slides on the paths over the resort ${slides.slice(1).join('/')} (size 1/2/3/4), ${hits} reached it; a run shut for ${shutHours.toFixed(0)} opening hours; avalanches cost ${row('avalanche')}, crews ${row('service')}, shots ${av.shots}; ${visitors} visitors, rating ${b.s.people.rating.toFixed(1)}, winter's profit ${profit}`);
    for (const n of news.slice(0, process.env.ALL ? 99 : post === 3 ? 14 : 8)) console.log(`      ${n.slice(0, process.env.ALL ? 400 : 230)}`);
    if (news.length > (post === 3 ? 14 : 8)) console.log(`      … and ${news.length - (post === 3 ? 14 : 8)} more lines`);
  }
}
