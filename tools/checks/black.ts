import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort, RunPlan, LiftPlan } from '../../src/sim/resort';
import { Session } from '../../src/game/session';

// Who skis a black run? One beside the first lift, and one that is the only way down from a second lift.
const seed = Number(process.argv[2] ?? 7);
const mode = process.argv[3] ?? 'beside';
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const s = new Session(resort, seed);
s.fitFleet();
const names = ['green', 'blue', 'red', 'black'];
const first = resort.lifts[0];
const ux = (first.top.x - first.base.x) / first.length;
const uz = (first.top.z - first.base.z) / first.length;

const tryRun = (top: { x: number; z: number }, base: { x: number; z: number }, want: number): RunPlan | null => {
  const len = Math.hypot(top.x - base.x, top.z - base.z);
  const nx = -(top.z - base.z) / len;
  const nz = (top.x - base.x) / len;
  let best: RunPlan | null = null;
  for (const bend of [60, -60, 120, -120, 220, -220, 340, -340, 480, -480, 640, -640]) {
    const sg = Math.sign(bend);
    const pts = [
      top.x + nx * 40 * sg, top.z + nz * 40 * sg,
      top.x * 0.7 + base.x * 0.3 + nx * bend, top.z * 0.7 + base.z * 0.3 + nz * bend,
      top.x * 0.35 + base.x * 0.65 + nx * bend, top.z * 0.35 + base.z * 0.65 + nz * bend,
      base.x + nx * 45 * sg, base.z + nz * 45 * sg,
    ];
    const rp = resort.planRun(pts, 36);
    console.log(`  bend ${bend}: ${names[rp.cls]} max ${(rp.maxGrade * 100).toFixed(0)}% len ${Math.round(rp.length)} ${rp.issues.join('; ')} | ${rp.notes.join('; ')}`);
    if (!rp.issues.length && rp.cls === want && !best) best = rp;
  }
  return best;
};

if (mode === 'beside') {
  const rp = tryRun(first.top, first.base, 3);
  if (rp) { resort.addRun(rp); console.log('added black beside the first lift'); } else console.log('no black beside the first lift');
} else {
  // a lift from the top of the first one further up, black only
  let pick: { lift: LiftPlan; run: RunPlan } | null = null;
  for (const len of [800, 1000, 650, 1200]) {
    for (const turn of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
      if (pick) break;
      const c = Math.cos(turn), sn = Math.sin(turn);
      const dx = ux * c - uz * sn, dz = ux * sn + uz * c;
      const bx = first.top.x - uz * 50 + dx * 30, bz = first.top.z + ux * 50 + dz * 30;
      const tx = bx + dx * len, tz = bz + dz * len;
      const p = resort.planLift('chair4', [{ x: bx, z: bz }, { x: tx, z: tz }]);
      console.log(`lift len ${len} turn ${turn}: rise ${Math.round(world.heightAt(tx, tz) - world.heightAt(bx, bz))} ${p.issues.join('; ')}`);
      if (p.issues.length || world.heightAt(tx, tz) - world.heightAt(bx, bz) < 150) continue;
      const rp = tryRun({ x: tx, z: tz }, { x: bx, z: bz }, 3);
      if (rp) pick = { lift: p, run: rp };
    }
  }
  if (pick) {
    resort.addLift(pick.lift);
    const again = resort.planRun(pick.run.points, 36);
    console.log('again', names[again.cls], again.issues);
    resort.addRun(again);
    s.fitFleet();
  } else console.log('no line found');
}
s.clock.speed = 1;
const p = s.people as any;
const bySkill = new Map<number, number[]>();
const take0 = p.take.bind(p);
p.take = (g: any, e: any) => {
  if (e.kind === 'run' && g.lastRun !== e.run.id) {
    const a = bySkill.get(e.run.id) ?? [0, 0, 0, 0];
    a[g.skill]++;
    bySkill.set(e.run.id, a);
  }
  return take0(g, e);
};
let shown = 0;
const route0 = p.route.bind(p);
p.route = (g: any, node: number, e: any) => {
  const net = p.net;
  if (g.skill === 3 && g.node === net.stationNode(first, 1) && shown < 6 && s.clock.day === 2 && s.clock.hour > 10) {
    shown++;
    const tot = p.acts.reduce((t: number, a: any) => t + (isNaN(a.u) ? 0 : a.u), 0);
    console.log(`expert at the top of ${first.name}, ${s.clock.hour.toFixed(1)} h, seen ${[...g.seen].join(',')}:`);
    for (const a of p.acts) console.log(`   ${a.e.kind} ${a.e.run?.name ?? a.e.lift?.name ?? ''} walk ${Math.round(a.walk)} time ${Math.round(a.e.by ? a.e.by[3] : a.e.time)} appealTo ${net.appeal[3][a.e.to].toFixed(2)} share ${isNaN(a.u) ? 'out' : (a.u / tot * 100).toFixed(0) + '%'}`);
  }
  return route0(g, node, e);
};
let last = 0;
for (let t = 0; s.clock.day <= 3 && t < 4_000_000; t++) {
  s.step(1 / 30 * 60);
  if (s.clock.day !== last && s.clock.hour > 15.5) {
    last = s.clock.day;
    console.log(`day ${s.clock.day}: on the mountain ${p.guests.length}, demand ${p.demand.map((x: number) => Math.round(x)).join('/')}`);
    for (const r of resort.runs) console.log(`  ${r.name} ${names[r.cls]} max ${(r.maxGrade * 100).toFixed(0)}% ${Math.round(r.length)} m: ×${p.runToday.get(r.id) ?? 0} by skill ${(bySkill.get(r.id) ?? []).join('/')} groomed ${r.groomed} surf ${r.surface.toFixed(2)}`);
    for (const l of resort.lifts) console.log(`  ${l.name} rides ${p.lifts.get(l.id).ridesToday}`);
    bySkill.clear();
  }
}
{
  const net = p.net;
  console.log('--- network');
  for (const e of net.edges) {
    if (e.kind === 'walk' && !(e.lift || true)) continue;
    const nm = e.kind === 'run' ? `${e.run.name} ${e.i0}-${e.i1} cls ${e.cls} ahead ${e.ahead}` : e.kind === 'lift' ? `${e.lift.name} ${e.s0}->${e.s1}` : e.kind;
    if (e.kind === 'walk' || e.kind === 'eat') continue;
    console.log(`  ${e.from} -> ${e.to} ${nm} time ${Math.round(e.time)} home3 from ${Math.round(net.home[3][e.from])} to ${Math.round(net.home[3][e.to])} appeal3 ${net.appeal[3][e.to].toFixed(2)}`);
  }
  for (const e of net.edges) if (e.kind === 'walk') console.log(`  walk ${e.from} -> ${e.to} time ${Math.round(e.time)}`);
  for (const l of resort.lifts) console.log(l.name, l.status, 'stations', l.stations?.length, 'nodes', l.stations.map((_: any, i: number) => net.stationNode(l, i)).join(','));
}
{
  const net = p.net;
  net.nodes.forEach((n: any, i: number) => console.log(i, Math.round(n.x), Math.round(n.y ?? world.heightAt(n.x, n.z)), Math.round(n.z), n.lift?.name ?? '', n.run?.name ?? ''));
  for (const l of resort.lifts) console.log(l.name, l.stations.map((st: any) => `${Math.round(st.x)},${Math.round(st.y)},${Math.round(st.z)}`).join(' -> '));
  for (const r of resort.runs) console.log(r.name, Math.round(r.line[0]), Math.round(r.line[1]), Math.round(r.line[2]), '->', Math.round(r.line[(r.count - 1) * 3]), Math.round(r.line[(r.count - 1) * 3 + 1]), Math.round(r.line[(r.count - 1) * 3 + 2]));
}
