import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { NetEdge, Network, Tables, buildNetwork, nearest, solveNetwork } from '../../src/sim/network';
import { LIFT_TYPES, carrierCount, onSnow } from '../../src/sim/liftTypes';

// The ways people go by are reckoned cheaply, and three things are kept instead of worked out again:
// here, that what comes out is to the last bit what the plain way gives.
//  1. the nearest place by the ways, against going over every way again and again until nothing changes;
//  2. a lift run at another pace, against the network drawn anew;
//  3. the snow shown on the runs from each run's kept outline, against the outline worked out afresh.
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};

// 1. made-up networks: some ways cost nothing, some are no way at all, some places cannot be reached
let rnd = 20261230;
const dice = (): number => {
  rnd = (Math.imul(rnd, 1664525) + 1013904223) | 0;
  return (rnd >>> 0) / 4294967296;
};
type Way = { from: number; to: number; secs: number };
const plain = (places: number, ways: Way[], to: number[]): Float32Array => {
  const dist = new Float32Array(places).fill(Infinity);
  for (const n of to) dist[n] = 0;
  for (let pass = 0; pass < places + 2; pass++) {
    let changed = false;
    for (const e of ways) {
      if (!(e.secs >= 0)) continue;
      if (dist[e.to] + e.secs < dist[e.from]) {
        const was = dist[e.from];
        dist[e.from] = dist[e.to] + e.secs;
        if (dist[e.from] !== was) changed = true;
      }
    }
    if (!changed) break;
  }
  return dist;
};
let graphs = 0;
let differ = 0;
let reached = 0;
for (let g = 0; g < 400; g++) {
  const places = 2 + Math.floor(dice() * 220);
  const ways: Way[] = [];
  const count = Math.floor(places * (0.5 + dice() * 5));
  for (let i = 0; i < count; i++) {
    const kind = dice();
    ways.push({ from: Math.floor(dice() * places), to: Math.floor(dice() * places), secs: kind < 0.1 ? -1 : kind < 0.15 ? 0 : kind < 0.2 ? Infinity : kind < 0.6 ? dice() * 900 : Math.fround(dice() * 90) + 60 });
  }
  const to: number[] = [];
  for (let i = Math.floor(dice() * 4); i >= (g % 17 === 0 ? 1 : 0); i--) to.push(Math.floor(dice() * places));
  const a = plain(places, ways, to);
  const b = nearest(places, ways as unknown as NetEdge[], to, (e) => (e as unknown as Way).secs);
  graphs++;
  if (!same(a, b)) differ++;
  for (const v of b) if (isFinite(v)) reached++;
}
say(differ === 0, `${graphs} made-up networks: the nearest place by the ways comes out as by going over every way until nothing changes (${differ} differ; ${reached} places reached in all)`);

// 2. and 3. on a mountain, with the starter resort and a morning's people on it
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const resort = new Resort(world, scatterWorld(world).forestDensity);
resort.buildStarter();
const s = new Session(resort, seed);
s.warmUp();
s.clock.speed = 3;
while (s.clock.hour < 10.5 || s.clock.hour > 16) s.step(1 / 30);
const people = s.people as unknown as { net: Network; lifts: Map<number, { n: number; total: number }>; guests: { path: NetEdge[] }[] };

/** The network drawn anew, with the ropes and bare stretches of the one people are on, and its tables. */
const afresh = (): Network => {
  const old = people.net;
  const net = buildNetwork(resort);
  net.edges.forEach((e, i) => {
    e.shut = old.edges[i].shut;
    e.soft = old.edges[i].soft;
    e.carry = old.edges[i].carry;
  });
  solveNetwork(net);
  return net;
};
const tablesSame = (a: Tables | null, b: Tables | null): boolean => {
  if (!a || !b) return !a === !b;
  const lists: (keyof Tables)[] = ['home', 'appeal', 'food', 'sight', 'lure'];
  for (const k of lists) {
    const x = a[k] as Float32Array[];
    const y = b[k] as Float32Array[];
    if (x.length !== y.length || x.some((t, i) => !same(t, y[i]))) return false;
  }
  if (a.homes.length !== b.homes.length || a.homes.some((h, i) => h.some((t, k) => !same(t, b.homes[i][k])))) return false;
  return same(a.ease, b.ease) && same(a.entry, b.entry);
};
const netSame = (a: Network, b: Network): boolean =>
  a.nodes.length === b.nodes.length &&
  a.edges.length === b.edges.length &&
  a.edges.every((e, i) => e.from === b.edges[i].from && e.to === b.edges[i].to && e.time === b.edges[i].time && e.kind === b.edges[i].kind) &&
  tablesSame(a.ski, b.ski) &&
  tablesSame(a.foot, b.foot) &&
  tablesSame(a.bike, b.bike) &&
  tablesSame(a.xc, b.xc);

const lift = resort.lifts.find((l) => !onSnow(l.type));
if (!lift) say(false, 'the starter resort has a lift whose pace can be set');
else {
  const before = people.net;
  const planned = people.guests.filter((g) => g.path.length > 0).length;
  say(netSame(before, afresh()), `before anything is changed, the network people are on is the one drawn anew (${before.nodes.length} places, ${before.edges.length} ways, ${people.guests.length} people about)`);
  const rides = (): number[] => people.net.edges.filter((e) => e.kind === 'lift' && e.lift === lift).map((e) => e.time);
  const full = rides();
  for (const pace of ['half', 'third', 'full'] as const) {
    resort.setLiftPace(lift.id, pace);
    s.step(0);
    const lr = people.lifts.get(lift.id)!;
    const fresh = afresh();
    const slower = rides().every((t, i) => (pace === 'full' ? t === full[i] : t > full[i]));
    say(
      people.net === before && netSame(people.net, fresh) && slower && lr.n === carrierCount(LIFT_TYPES[lift.type], lr.total, pace),
      `${lift.name} run at "${pace}": the network is not drawn again, its rides take ${pace === 'full' ? 'what they took' : 'longer'} (${rides()[0].toFixed(0)} s), ${lr.n} carriers on the rope, and every table is what a network drawn anew gives`,
    );
  }
  const still = people.guests.filter((g) => g.path.length > 0).length;
  say(planned === 0 || still > 0, `people keep the way they had planned over a change of pace (${planned} with a plan before, ${still} after)`);
  // something built or removed is still another network
  const other = resort.lifts.find((l) => l !== lift);
  if (other) {
    resort.removeLift(other.id);
    s.step(0);
    say(people.net !== before && netSame(people.net, afresh()), `${other.name} removed: the network is drawn again`);
    resort.undo();
    s.step(0);
  }
}

// 3. the snow on the runs: with every outline kept, and with them all thrown away
const layers = (): Uint8Array[] => [world.pisteWear, world.pisteSoft, world.pisteDeep, world.pisteThin].map((a) => Uint8Array.from(a));
const inner = resort as unknown as { coverKept: Map<number, unknown>; coverOf: Map<number, unknown> };
const show = (): void => {
  inner.coverOf.clear();
  resort.showSnow((x, z) => resort.snow.depthAt(s.weather, x, z));
};
show();
const kept = layers();
const outlines = inner.coverKept.size;
inner.coverKept.clear();
show();
const cold = layers();
say(outlines === resort.runs.length && kept.every((a, i) => same(a, cold[i])), `the snow shown on ${resort.runs.length} runs from their kept outlines is what it is with the outlines worked out afresh`);
// a run made wider has another outline: the kept one is not used for it
const run = resort.runs[0];
const wasWidth = run.width;
(run as { width: number }).width = wasWidth + 12;
show();
const wide = layers();
inner.coverKept.clear();
show();
const wideCold = layers();
say(wide.every((a, i) => same(a, wideCold[i])) && !wide.every((a, i) => same(a, kept[i])), `${run.name} made 12 m wider: its snow is drawn on the wider outline, not on the one kept`);
(run as { width: number }).width = wasWidth;

process.exit(failed ? 1 : 0);
