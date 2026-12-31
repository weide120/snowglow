import { mulberry32 } from '../core/rng';
import { LOT_SLOTS, LotEntry, lotEntry, lotWayIn, lotWayOut } from '../gen/carPark';
import { HOUSE_SCALE } from '../gen/houses';
import { BAY_MIDDLE, ROAD_LIFT, Roadway } from '../gen/roadway';
import { World } from '../gen/terrain';

/**
 * How the cars drive. Each goes its own way, worked out when it sets off: along the road, into a
 * place at the roadside, or up to a car park and into a place there. On that way it looks ahead and
 * brakes for whatever is really there: the car in front, a bus, somebody on the road. How many are
 * left standing is the number of day visitors who are here. No picture in it, so it can be checked.
 */
export interface CarKind {
  /** half its length and half its width, m */
  long: number;
  half: number;
  /** from its middle to its axles, m, and the size of its wheels */
  axle: number;
  wheel: number;
}
const S = HOUSE_SCALE;
/** hatchback, estate with a roof box, off-roader with skis on the roof, van */
export const CAR_KINDS: CarKind[] = [
  { long: 1.98 * S, half: 0.86 * S, axle: 1.22 * S, wheel: 0.33 * S },
  { long: 2.2 * S, half: 0.88 * S, axle: 1.36 * S, wheel: 0.33 * S },
  { long: 2.12 * S, half: 0.92 * S, axle: 1.32 * S, wheel: 0.38 * S },
  { long: 2.28 * S, half: 0.94 * S, axle: 1.42 * S, wheel: 0.35 * S },
];
export const BUS_KIND: CarKind = { long: 5.4 * S, half: 1.22 * S, axle: 3.2 * S, wheel: 0.46 * S };
export const PAINTS = 10;
/** cars keep this far right of the middle line, m */
const LANE = 2.05;
const BUS_LANE = 2.2;
const MOST = 26;

/** A piece of a way, driven forwards or backwards, with a stop at its end unless it leads off the map. */
interface Piece {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** metres to each point, the speed it may be passed at, how far along the valley road it is (NaN off it), and whether it is under a piste */
  d: Float32Array;
  v: Float32Array;
  road: Float32Array;
  under: Uint8Array;
  long: number;
  back: boolean;
  /** where it gives way, m along (or never), and to whom: a place on the valley road and the ways those there are going */
  give: number;
  giveAt: number;
  giveTo: number[];
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

export interface Car extends Pose {
  kind: number;
  paint: number;
  way: Piece[];
  leg: number;
  s: number;
  v: number;
  acc: number;
  /** seconds it has stood for something, and what it is told to look past for a while */
  stood: number;
  past: number;
  /** how far the wheels have turned, and how far the front ones are turned in, radians */
  spin: number;
  steer: number;
  brake: boolean;
  /** -1 blinking left, 1 right */
  blink: number;
  hidden: boolean;
  dir: number;
  /** the place it is going to (lot -1: at the roadside), or none */
  lot: number;
  slot: number;
  coming: boolean;
  /** waiting to pull out */
  ready: boolean;
}

export interface Lot {
  x: number;
  y: number;
  z: number;
  rot: number;
  /** the road in, from the valley road, as x,z pairs */
  line: number[];
  /** the share of its places taken, 0..1 */
  full: number;
}
export interface Parked extends Pose {
  kind: number;
  paint: number;
  /** when it was left there, in seconds of the drivers' clock */
  since: number;
}
export interface BusAt {
  s: number;
  dir: number;
  dwell: number;
}
export interface Bus extends Pose {
  s: number;
  v: number;
  dir: number;
  aside: number;
  spin: number;
  brake: boolean;
  blink: number;
}

interface Place {
  /** the car standing there */
  car: Parked | null;
  /** one is on its way to it */
  held: boolean;
  /** kept free: a bus stops here */
  shut?: boolean;
}

/** Somebody on foot or on skis near a road: where they are, and where they will be in a moment. */
export type Walkers = readonly number[];

export function createDriving(world: World, road: Roadway) {
  const rnd = mulberry32(world.seed * 19 + 77);
  const cars: Car[] = [];
  const buses: Bus[] = [];
  const P = { x: 0, y: 0, z: 0, tx: 0, tz: 1 };
  const bays: Place[] = road.slots.map(() => ({ car: null, held: false }));
  let lots: { at: Lot; key: string; places: Place[]; join: number; entry: LotEntry }[] = [];
  let clock = 0;
  let late = 0;
  let due = 2;
  let first = true;

  const draw = (): number => {
    const k = rnd();
    return k < 0.4 ? 0 : k < 0.66 ? 1 : k < 0.9 ? 2 : 3;
  };

  /** A piece through these points: [x, y, z, how far along the road or NaN, under a piste], with corners as sharp as a car can take. */
  const piece = (pts: number[][], back: boolean, most: number, stops: boolean): Piece => {
    // no two points in one place
    const p = pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[2] - pts[i - 1][2]) > 0.2);
    const n = p.length;
    const out: Piece = { x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), d: new Float32Array(n), v: new Float32Array(n), road: new Float32Array(n), under: new Uint8Array(n), long: 0, back, give: Infinity, giveAt: 0, giveTo: [] };
    for (let i = 0; i < n; i++) {
      out.x[i] = p[i][0];
      out.y[i] = p[i][1];
      out.z[i] = p[i][2];
      out.road[i] = p[i][3];
      out.under[i] = p[i][4] ? 1 : 0;
      if (i) out.d[i] = out.d[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][2] - p[i - 1][2]);
    }
    out.long = out.d[n - 1];
    for (let i = 0; i < n; i++) {
      // as fast as the bend allows, and slowly past the houses
      let a = i;
      let c = i;
      while (a > 0 && out.d[i] - out.d[a] < 5) a--;
      while (c < n - 1 && out.d[c] - out.d[i] < 5) c++;
      let turn = 0;
      if (a < i && c > i) {
        turn = Math.atan2(out.x[c] - out.x[i], out.z[c] - out.z[i]) - Math.atan2(out.x[i] - out.x[a], out.z[i] - out.z[a]);
        turn = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
      }
      const bend = turn / Math.max(1, (out.d[c] - out.d[a]) / 2);
      const near = Number.isNaN(out.road[i]) ? most : Math.abs(out.road[i] - road.stop) < 260 ? Math.min(most, 9) : most;
      out.v[i] = Math.max(1.4, Math.min(near, Math.sqrt(2.4 / Math.max(0.001, bend))));
    }
    if (stops) out.v[n - 1] = 0;
    // braking in good time for what comes
    for (let i = n - 2; i >= 0; i--) out.v[i] = Math.min(out.v[i], Math.sqrt(out.v[i + 1] ** 2 + 2 * 1.7 * (out.d[i + 1] - out.d[i])));
    return out;
  };
  /** Round the corners of a line of points and set points along it every metre and a half. */
  const rounded = (pts: number[][]): number[][] => {
    let p = pts;
    for (let k = 0; k < 3; k++) {
      const q: number[][] = [p[0]];
      for (let i = 0; i + 1 < p.length; i++) {
        const a = p[i];
        const b = p[i + 1];
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
        // (a corner is cut no further back than a few metres, however long the straight before it)
        const f = Math.min(0.25, 4.5 / Math.max(0.1, l) / (k + 1));
        const at = (t: number): number[] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, NaN, t < 0.5 ? a[4] : b[4]];
        if (i > 0) q.push(at(f));
        if (i + 2 < p.length) q.push(at(1 - f));
      }
      q.push(p[p.length - 1]);
      p = q;
    }
    const out: number[][] = [p[0]];
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i];
      const b = p[i + 1];
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const steps = Math.max(1, Math.round(l / 1.5));
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, NaN, t < 0.5 ? a[4] : b[4]]);
      }
    }
    return out;
  };
  /** Along the valley road from s0 to s1, `side(s)` metres off its middle. */
  const along = (s0: number, s1: number, side: (s: number) => number): number[][] => {
    const dir = s1 > s0 ? 1 : -1;
    const out: number[][] = [];
    const steps = Math.max(1, Math.round(Math.abs(s1 - s0) / 2));
    for (let i = 0; i <= steps; i++) {
      const s = s0 + ((s1 - s0) * i) / steps;
      road.point(s, side(s) * dir, P);
      out.push([P.x, P.y, P.z, s, 0]);
    }
    return out;
  };
  const ease = (t: number): number => {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
  };
  const under = (x: number, z: number): boolean => {
    const i = Math.round((x + world.size / 2) / world.cell);
    const j = Math.round((z + world.size / 2) / world.cell);
    return i >= 0 && j >= 0 && i < world.grid && j < world.grid && world.pisteCover[j * world.grid + i] > 0.5;
  };
  /** a place in a car park's own measure, out in the world */
  const inLot = (l: Lot, x: number, z: number): number[] => {
    const c = Math.cos(l.rot);
    const s = Math.sin(l.rot);
    return [l.x + (c * x + s * z) * S, l.y + 0.1 * S, l.z + (c * z - s * x) * S, NaN, 0];
  };
  /** the road in to a car park, kept to the right, from (or to) the valley road */
  const spur = (line: number[], up: boolean): number[][] => {
    const l = { line };
    const n = line.length / 2;
    const out: number[][] = [];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const c = Math.min(n - 1, i + 1);
      const tx = l.line[c * 2] - l.line[a * 2];
      const tz = l.line[c * 2 + 1] - l.line[a * 2 + 1];
      const k = ((up ? 1.45 : -1.45) / (Math.hypot(tx, tz) || 1));
      const x = l.line[i * 2];
      const z = l.line[i * 2 + 1];
      out.push([x - tz * k, world.heightAt(x, z) + ROAD_LIFT, z + tx * k, NaN, under(x, z) ? 1 : 0]);
    }
    return up ? out : out.reverse();
  };

  const stand = (lot: number, slot: number, kind: number, paint: number): Parked => {
    let yaw = 0;
    let q: number[];
    if (lot < 0) {
      const b = road.slots[slot];
      road.point(b.s, BAY_MIDDLE * b.side, P);
      q = [P.x, P.y, P.z];
      yaw = Math.atan2(P.tx * b.side, P.tz * b.side);
    } else {
      const l = lots[lot].at;
      const p = LOT_SLOTS[slot];
      q = inLot(l, p.x, p.z);
      yaw = l.rot + (p.nose > 0 ? 0 : Math.PI);
    }
    const out: Parked = { kind, paint, x: q[0], y: q[1], z: q[2], yaw, pitch: 0, roll: 0, since: clock };
    if (lot < 0) {
      const b = road.slots[slot];
      const h = (s: number, o: number): number => {
        road.point(s, o * b.side, P);
        return P.y;
      };
      out.pitch = -Math.atan2(h(b.s + 2 * b.side, BAY_MIDDLE) - h(b.s - 2 * b.side, BAY_MIDDLE), 4);
      out.roll = -Math.atan2(h(b.s, BAY_MIDDLE + 1) - h(b.s, BAY_MIDDLE - 1), 2);
    }
    return out;
  };

  const fresh = (kind: number, paint: number, way: Piece[], dir: number): Car => ({
    kind, paint, way, leg: 0, s: 0, v: 0, acc: 0, stood: 0, past: 0, spin: rnd() * 6, steer: 0, brake: false, blink: 0, hidden: false, dir, lot: -1, slot: -1, coming: false, ready: false,
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0,
  });

  /** Where along a piece, and a little beyond its ends: into `out` as x, y, z. */
  const O = [0, 0, 0];
  const on = (p: Piece, s: number, out = O): number[] => {
    const n = p.d.length;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (p.d[m] <= s) lo = m;
      else hi = m;
    }
    const f = (s - p.d[lo]) / Math.max(1e-4, p.d[hi] - p.d[lo]);
    out[0] = p.x[lo] + (p.x[hi] - p.x[lo]) * f;
    out[1] = p.y[lo] + (p.y[hi] - p.y[lo]) * f;
    out[2] = p.z[lo] + (p.z[hi] - p.z[lo]) * f;
    out[3] = lo;
    return out;
  };
  const A = [0, 0, 0, 0];
  const B = [0, 0, 0, 0];
  const settle = (c: Car, dt: number): void => {
    const p = c.way[c.leg];
    const k = CAR_KINDS[c.kind];
    const way = p.back ? -1 : 1;
    on(p, c.s + k.axle * way, A);
    on(p, c.s - k.axle * way, B);
    c.x = (A[0] + B[0]) / 2;
    c.y = (A[1] + B[1]) / 2;
    c.z = (A[2] + B[2]) / 2;
    c.yaw = Math.atan2(A[0] - B[0], A[2] - B[2]);
    // it dips its nose when it brakes, and leans out of a bend
    const slope = Math.atan2(A[1] - B[1], k.axle * 2);
    c.pitch = -slope - Math.max(-0.035, Math.min(0.025, c.acc * way * 0.008));
    on(p, c.s + k.axle * way + 0.8 * way, B);
    let st = Math.atan2(B[0] - A[0], B[2] - A[2]) - c.yaw + (p.back ? Math.PI : 0);
    st = Math.atan2(Math.sin(st), Math.cos(st));
    if (p.back) st = Math.atan2(Math.sin(st + Math.PI), Math.cos(st + Math.PI));
    c.steer += (Math.max(-0.55, Math.min(0.55, st)) - c.steer) * Math.min(1, dt * 6);
    c.roll = Math.max(-0.03, Math.min(0.03, c.steer * c.v * 0.012));
    on(p, c.s, A);
    c.hidden = p.under[A[3]] > 0;
  };

  /**
   * What is in the way: circles of [x, z, radius, how fast it goes along x and z, whose (-1 a person)].
   * The cars and buses, which move with every step, and after them the people, who are where they
   * were told to be for all the steps of one call.
   */
  const block: number[] = [];
  const afoot: number[] = [];
  const CAR_AT = [-0.58, 0, 0.58];
  const BUS_AT = [-0.86, -0.5, -0.15, 0.15, 0.5, 0.86];
  const put = (q: Pose, k: CarKind, v: number, who: number, at: number[]): void => {
    const sx = Math.sin(q.yaw);
    const sz = Math.cos(q.yaw);
    for (const f of at) block.push(q.x + sx * k.long * f, q.z + sz * k.long * f, 1.25, sx * v, sz * v, who);
  };
  const blockAll = (): void => {
    block.length = 0;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c.ready && !c.hidden) put(c, CAR_KINDS[c.kind], c.way[c.leg].back ? -c.v : c.v, i, CAR_AT);
    }
    for (let i = 0; i < buses.length; i++) put(buses[i], BUS_KIND, buses[i].v, 1000 + i, BUS_AT);
  };
  const blockAfoot = (walkers: Walkers): void => {
    afoot.length = 0;
    for (let i = 0; i + 3 < walkers.length; i += 4) {
      afoot.push(walkers[i], walkers[i + 1], 0.75, 0, 0, -1);
      afoot.push(walkers[i + 2], walkers[i + 3], 0.75, 0, 0, -1);
    }
  };
  let ahead = Infinity;
  let aheadV = 0;
  let aheadWho = 0;
  const F = [0, 0, 0, 0];
  /** How far the way ahead is clear, from the front bumper: into `ahead`, with how fast what is there goes. */
  const look = (at: (s: number, out: number[]) => number[], s0: number, reach: number, half: number, self: number, blind: boolean, cx: number, cz: number): void => {
    ahead = Infinity;
    aheadV = 0;
    aheadWho = 0;
    // (where the way begins is the same for everything in the way: worked out once, not for each)
    at(s0, F);
    fromX = F[0];
    fromZ = F[2];
    scan(block, at, s0, reach, half, self, blind, cx, cz);
    scan(afoot, at, s0, reach, half, self, blind, cx, cz);
  };
  let fromX = 0;
  let fromZ = 0;
  const scan = (block: number[], at: (s: number, out: number[]) => number[], s0: number, reach: number, half: number, self: number, blind: boolean, cx: number, cz: number): void => {
    // (whatever is further off than this cannot be met within `reach`: the longest of them, a bus, with
    // its width and the other's, comes to less than fourteen metres. Most of the list goes out here.)
    const far = (reach + 14) * (reach + 14);
    for (let i = 0; i < block.length; i += 6) {
      if (block[i + 5] === self || (blind && block[i + 5] >= 0)) continue;
      const ox = block[i];
      const oz = block[i + 1];
      if ((ox - cx) * (ox - cx) + (oz - cz) * (oz - cz) > far) continue;
      const r = block[i + 2] + half + 0.2;
      for (let d = 0; d < Math.min(reach, ahead); d += 1.2) {
        if (d === 0) {
          F[0] = fromX;
          F[2] = fromZ;
        } else at(s0 + d, F);
        const e = Math.hypot(F[0] - ox, F[2] - oz);
        if (e > r + 6) {
          d += e - r - 5;
          continue;
        }
        if (e >= r) continue;
        at(s0 + d + 1, B);
        const l = Math.hypot(B[0] - F[0], B[2] - F[2]) || 1;
        ahead = d;
        aheadV = Math.max(0, (block[i + 3] * (B[0] - F[0]) + block[i + 4] * (B[2] - F[2])) / l);
        aheadWho = block[i + 5];
        break;
      }
    }
  };
  /** The push on the pedal for a free speed and what is ahead (the "intelligent driver": keeps a second's distance). */
  const pedal = (v: number, free: number, gap: number, vl: number): number => {
    const a = 1.9;
    const b = 2.4;
    let out = v > free ? -Math.min(3, (v - free) * 2.4) : a * (1 - (v / Math.max(0.3, free)) ** 4);
    if (gap < Infinity) {
      const want = 1.1 + Math.max(0, v * 1.0 + (v * (v - vl)) / (2 * Math.sqrt(a * b)));
      out = Math.min(out, a * (1 - (want / Math.max(0.05, gap)) ** 2));
    }
    return Math.max(-8, out);
  };

  /** Is the lane free behind a car that wants to pull out at s, going `dir`? */
  const laneFree = (s: number, dir: number, self = -1): boolean => {
    let free = true;
    const clash = (at: number, d: number, v: number): boolean => {
      if (d !== dir || Number.isNaN(at)) return false;
      const behind = (s - at) * dir;
      return behind > (self >= 1000 ? -14 : -9) && behind < 14 + v * 2.6;
    };
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.ready || i === self) continue;
      const p = c.way[c.leg];
      on(p, c.s, A);
      if (clash(p.road[A[3]], c.dir, c.v)) return false;
    }
    // (a bus is long, and one at its stop is not in the lane)
    buses.forEach((b, i) => {
      if (self === 1000 + i || b.aside > 0.9) return;
      if (clash(b.s, b.dir, Math.max(3, b.v)) || (b.dir === dir && Math.abs(b.s - s) < 16)) free = false;
    });
    return free;
  };

  const endOf = (dir: number): number => (dir > 0 ? road.total : 0);
  /** the free place at the roadside furthest up the row, reached past nobody: cars fill a row from its head */
  const bayFor = (dir: number): number => {
    let best = -1;
    road.slots.forEach((b, i) => {
      if (b.side !== dir || bays[i].car || bays[i].held || bays[i].shut) return;
      const behind = road.slots.findIndex((q) => q.side === dir && Math.abs(q.s - (b.s - dir * (b.s > 0 ? 7.7 : 0))) < 1);
      if (behind >= 0 && (bays[behind].car || bays[behind].held)) return;
      if (best < 0 || (b.s - road.slots[best].s) * dir > 0) best = i;
    });
    return best;
  };
  const bayLeaving = (): number => {
    const can: number[] = [];
    road.slots.forEach((b, i) => {
      if (!bays[i].car || cars.some((c) => c.ready && c.slot === i)) return;
      const front = road.slots.findIndex((q) => q.side === b.side && Math.abs(q.s - (b.s + b.side * 7.7)) < 1);
      if (front < 0 || (!bays[front].car && !bays[front].held)) can.push(i);
    });
    return can.length ? can[Math.floor(rnd() * can.length)] : -1;
  };
  const kept = (places: Place[]): number => places.reduce((a, p) => a + (p.car || p.held ? 1 : 0), 0);

  const comeToBay = (): boolean => {
    let dir = rnd() < 0.5 ? 1 : -1;
    let k = bayFor(dir);
    if (k < 0) k = bayFor((dir = -dir));
    if (k < 0) return false;
    const b = road.slots[k];
    const from = endOf(-dir);
    if (!laneFree(from, dir) || Math.abs(b.s - from) < 60) return false;
    const side = (s: number): number => LANE + (BAY_MIDDLE - LANE) * ease(1 - ((b.s - s) * dir) / 13);
    const c = fresh(draw(), Math.floor(rnd() * PAINTS), [piece(along(from, b.s, side), false, 12 + rnd() * 3, true)], dir);
    c.v = 11;
    c.slot = k;
    c.coming = true;
    bays[k].held = true;
    cars.push(c);
    settle(c, 0);
    return true;
  };
  const leaveBay = (): boolean => {
    const k = bayLeaving();
    if (k < 0) return false;
    const b = road.slots[k];
    const p = bays[k].car!;
    const side = (s: number): number => LANE + (BAY_MIDDLE - LANE) * (1 - ease(((s - b.s) * b.side) / 13));
    const c = fresh(p.kind, p.paint, [piece(along(b.s, endOf(b.side), side), false, 12 + rnd() * 3, false)], b.side);
    c.slot = k;
    c.ready = true;
    cars.push(c);
    settle(c, 0);
    return true;
  };
  /** which side of the valley road a car park's own road leaves it on: +1 the right of those going up the line */
  const sideOf = (l: { at: Lot; join: number }): number => {
    road.point(l.join, 0, P);
    const n = l.at.line.length;
    const q = Math.min(n - 2, 6);
    return (l.at.line[q] - P.x) * -P.tz + (l.at.line[q + 1] - P.z) * P.tx > 0 ? 1 : -1;
  };
  const comeToLot = (i: number): boolean => {
    const l = lots[i];
    const free: number[] = [];
    l.places.forEach((p, k) => !p.car && !p.held && !p.shut && free.push(k));
    if (!free.length) return false;
    // (the front rows first)
    const k = free[Math.floor(rnd() * Math.min(free.length, 14))];
    const dir = l.join > road.total * 0.12 && (rnd() < 0.5 || l.join > road.total * 0.88) ? 1 : -1;
    const from = endOf(-dir);
    if (!laneFree(from, dir) || Math.abs(l.join - from) < 60) return false;
    const inward = [...spur(l.entry.line, true).slice(1, -1), ...lotWayIn(l.entry, LOT_SLOTS[k]).map(([x, z]) => inLot(l.at, x, z))];
    const start = along(from, l.join - dir * 9, () => LANE);
    const way = piece([...start, ...rounded([start[start.length - 1], ...inward]).slice(1)], false, 12 + rnd() * 3, true);
    if (sideOf(l) !== dir) {
      // across the other lane: only when nobody is coming
      way.give = way.d[start.length - 1] - 1;
      way.giveAt = l.join;
      way.giveTo = [-dir];
    }
    const c = fresh(draw(), Math.floor(rnd() * PAINTS), [way], dir);
    c.v = 11;
    c.lot = i;
    c.slot = k;
    c.coming = true;
    l.places[k].held = true;
    cars.push(c);
    settle(c, 0);
    return true;
  };
  const leaveLot = (i: number): boolean => {
    const l = lots[i];
    const full: number[] = [];
    l.places.forEach((p, k) => p.car && full.push(k));
    if (!full.length) return false;
    const k = full[Math.floor(rnd() * full.length)];
    const p = l.places[k].car!;
    const dir = l.join > road.total * 0.12 && (rnd() < 0.5 || l.join > road.total * 0.88) ? -1 : 1;
    const w = lotWayOut(l.entry, LOT_SLOTS[k]);
    const down = spur(l.entry.line, false).slice(1);
    const start = along(l.join + dir * 9, endOf(dir), () => LANE);
    const outward = [...w.on.map(([x, z]) => inLot(l.at, x, z)), ...down.slice(0, -1), start[0]];
    const out = rounded(outward);
    const way = piece([...out, ...start.slice(1)], false, 12 + rnd() * 3, false);
    // at the mouth it waits for a gap: in its own lane, and in the one it has to cross
    let q = 0;
    while (q < out.length - 1 && Math.hypot(out[q][0] - l.at.line[0], out[q][2] - l.at.line[1]) > 8.5) q++;
    way.give = way.d[Math.min(q, way.d.length - 1)];
    way.giveAt = l.join;
    way.giveTo = sideOf(l) === dir ? [dir] : [dir, -dir];
    const c = fresh(p.kind, p.paint, [piece(rounded(w.back.map(([x, z]) => inLot(l.at, x, z))), true, 1.8, true), way], dir);
    c.lot = i;
    c.slot = k;
    l.places[k].car = null;
    cars.push(c);
    settle(c, 0);
    return true;
  };
  const passThrough = (): boolean => {
    const dir = rnd() < 0.5 ? 1 : -1;
    if (!laneFree(endOf(-dir), dir)) return false;
    const c = fresh(draw(), Math.floor(rnd() * PAINTS), [piece(along(endOf(-dir), endOf(dir), () => LANE), false, 12 + rnd() * 3, false)], dir);
    c.v = 11;
    cars.push(c);
    settle(c, 0);
    return true;
  };

  const BP = [0, 0, 0, 0];
  const busAt = (b: Bus) => (s: number, out: number[]): number[] => {
    road.point(b.s + s * b.dir, (BUS_LANE + b.aside * 3.3) * b.dir, P);
    out[0] = P.x;
    out[1] = P.y;
    out[2] = P.z;
    return out;
  };
  const settleBus = (b: Bus): void => {
    const at = busAt(b);
    at(BUS_KIND.axle, BP);
    const [ax, ay, az] = BP;
    at(-BUS_KIND.axle, BP);
    b.x = (ax + BP[0]) / 2;
    b.y = (ay + BP[1]) / 2;
    b.z = (az + BP[2]) / 2;
    b.yaw = Math.atan2(ax - BP[0], az - BP[2]);
    b.pitch = -Math.atan2(ay - BP[1], BUS_KIND.axle * 2);
  };
  const runBuses = (want: readonly BusAt[], dt: number): void => {
    while (buses.length > want.length) buses.pop();
    want.forEach((w, i) => {
      let b = buses[i];
      if (!b) buses.push((b = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, s: w.s, v: 0, dir: w.dir, aside: w.dwell > 0 ? 1 : 0, spin: 0, brake: false, blink: 0 }));
      const off = (w.s - b.s) * b.dir;
      // (turned round, or the clock has run on: it is where the timetable has it)
      // (it waits for a gap before it turns, or draws out from its stop)
      const clear = laneFree(w.s, w.dir, 1000 + i);
      // (far behind its timetable it is put forward, if there is room there; if not it drives on after it)
      const turns = w.dir !== b.dir || (Math.abs(off) > 90 && clear);
      if (turns && !clear) {
        b.v = 0;
        b.brake = true;
        settleBus(b);
        return;
      }
      const calls = w.dwell > 0 && Math.abs(w.s - b.s) < 8;
      const hold = !calls && b.aside > 0.95 && !laneFree(b.s, b.dir, 1000 + i);
      if (turns) {
        b.dir = w.dir;
        if (Math.abs(off) > 90) b.aside = w.dwell > 0 ? 1 : 0;
        b.s = w.s;
        b.v = 0;
      } else {
        look(busAt(b), BUS_KIND.long, 45, BUS_KIND.half, 1000 + i, b.brake && b.v < 0.05 && b.blink > 9, b.x, b.z);
        const free = hold ? 0 : Math.max(0, Math.min(16, w.dwell > 0 ? off * 0.7 : 12 + (off - 3) * 0.25));
        const acc = pedal(b.v, free, ahead, aheadV);
        b.brake = acc < -0.5 || w.dwell > 0;
        b.v = Math.max(0, Math.min(b.v + acc * dt, Math.max(0, ahead - 0.4) / Math.max(dt, 1e-3)));
        const go = Math.min(b.v * dt, Math.max(0, off + 2));
        b.s += go * b.dir;
        b.spin += go / BUS_KIND.wheel;
      }
      const aside = hold || calls ? 1 : 0;
      b.blink = aside > b.aside + 0.05 ? 1 : aside < b.aside - 0.05 ? -1 : 0;
      b.aside += Math.max(-dt * 0.45, Math.min(dt * 0.45, aside - b.aside));
      settleBus(b);
    });
  };

  const drive = (dt: number): void => {
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const k = CAR_KINDS[c.kind];
      const p = c.way[c.leg];
      if (c.ready) {
        c.blink = -1;
        c.stood += dt;
        if (c.stood < 1.5 || !laneFree(road.slots[c.slot].s, c.dir)) continue;
        c.ready = false;
        c.stood = 0;
        bays[c.slot].car = null;
      }
      const way = (s: number, out: number[]): number[] => on(p, s, out);
      const reach = 8 + c.v * c.v * 0.3 + c.v * 1.4;
      look(way, c.s + k.long, Math.min(reach, Math.max(0.5, p.long - c.s - k.long + 1)), k.half, i, c.past > 0, c.x, c.z);
      on(p, c.s, A);
      const j = A[3];
      const f = (c.s - p.d[j]) / Math.max(0.01, p.d[Math.min(p.d.length - 1, j + 1)] - p.d[j]);
      const free = p.v[j] + (p.v[Math.min(p.v.length - 1, j + 1)] - p.v[j]) * Math.max(0, Math.min(1, f));
      const stopAt = p.give - c.s - k.long;
      if (stopAt > -2.5 && stopAt < 40 && !p.giveTo.every((d) => laneFree(p.giveAt, d, i))) {
        const gap = Math.max(0.05, stopAt + 0.8);
        if (gap < ahead) {
          ahead = gap;
          aheadV = 0;
          aheadWho = -2;
        }
      }
      const acc = pedal(c.v, Math.max(0.35, free), ahead, aheadV);
      c.acc += (acc - c.acc) * Math.min(1, dt * 5);
      c.v = Math.max(0, Math.min(c.v + acc * dt, Math.max(0, ahead - 0.3) / Math.max(dt, 1e-3)));
      c.s += c.v * dt;
      c.spin += ((p.back ? -1 : 1) * c.v * dt) / k.wheel;
      c.brake = acc < -0.7 || (c.v < 0.2 && ahead < 5);
      // two cars that wait for each other: the one that has waited longest goes on round
      c.past = Math.max(0, c.past - dt);
      c.stood = c.v < 0.15 ? c.stood + dt : 0;
      if (c.stood > 14 && aheadWho >= 0) {
        c.past = 5;
        c.stood = 0;
      }
      const left = p.long - c.s;
      c.blink = c.coming && left < 45 ? 1 : c.slot >= 0 && !c.coming && c.lot < 0 && c.s < 16 ? -1 : 0;
      if (left < 0.12) {
        if (c.leg + 1 < c.way.length) {
          c.leg++;
          c.s = 0;
          c.v = 0;
        } else {
          if (c.coming) {
            const at = c.lot < 0 ? bays[c.slot] : lots[c.lot].places[c.slot];
            at.held = false;
            at.car = stand(c.lot, c.slot, c.kind, c.paint);
          }
          cars.splice(i--, 1);
          continue;
        }
      }
      settle(c, dt);
    }
  };

  let turnOf = 0;
  /** Bring the places in line with the visitors who are here: by cars that come and go, and at once where the clock has run ahead. */
  const keep = (dt: number, hour: number, village: number, eye: { x: number; z: number } | null): void => {
    const groups = [{ places: bays, want: Math.round(bays.reduce((a, p) => a + (p.shut ? 0 : 1), 0) * Math.max(0, Math.min(1, village))), lot: -1 }, ...lots.map((l, i) => ({ places: l.places, want: Math.round(l.places.reduce((a, p) => a + (p.shut ? 0 : 1), 0) * Math.max(0, Math.min(1, l.at.full))), lot: i }))];
    late -= dt;
    due -= dt;
    let behind = 0;
    let sent = false;
    // (in turn: the village's own places must not take every car)
    const from = turnOf;
    for (let q = 0; q < groups.length; q++) {
      const g = groups[(q + from) % groups.length];
      const leaving = cars.reduce((a, c) => a + (c.ready && c.lot === g.lot ? 1 : 0), 0);
      const miss = g.want - (kept(g.places) - leaving);
      behind += Math.abs(miss);
      if (!miss) continue;
      const at = g.lot < 0 ? { x: world.village.x, z: world.village.z } : lots[g.lot].at;
      const seen = eye !== null && Math.hypot(eye.x - at.x, eye.z - at.z) < 700;
      // out of sight, or far behind: they simply are there, or gone
      const n = first || Math.abs(miss) > 14 ? Math.abs(miss) - (first ? 0 : 6) : late <= 0 && (!seen || Math.abs(miss) > 5) ? 1 : 0;
      for (let k = 0; k < n; k++) {
        const can: number[] = [];
        g.places.forEach((p, i) => (miss > 0 ? !p.car && !p.held && !p.shut : p.car && !cars.some((c) => c.ready && c.lot === g.lot && c.slot === i)) && can.push(i));
        if (!can.length) break;
        const i = g.lot >= 0 && miss > 0 ? can[Math.floor(rnd() * Math.min(can.length, 9))] : can[Math.floor(rnd() * can.length)];
        g.places[i].car = miss > 0 ? stand(g.lot, i, draw(), Math.floor(rnd() * PAINTS)) : null;
      }
      if (n || due > 0 || sent || cars.length >= MOST) continue;
      if (g.lot < 0) sent = miss > 0 ? comeToBay() : cars.filter((c) => c.ready).length < 4 && leaveBay();
      else {
        // (one way at a time on a car park's own road and lanes)
        const mine = cars.filter((c) => c.lot === g.lot);
        if (mine.length < 4 && mine.every((c) => c.coming === miss > 0 && (c.coming || Math.hypot(c.x - at.x, c.z - at.z) > 40))) sent = miss > 0 ? comeToLot(g.lot) : leaveLot(g.lot);
      }
    }
    if (sent) turnOf = (turnOf + 1) % groups.length;
    if (late <= 0) late = 5;
    first = false;
    if (due > 0) return;
    // and those who only pass through
    const through = hour > 5.5 && hour < 22 ? 0.35 : 0.04;
    if (!sent && cars.length < MOST && rnd() < through) passThrough();
    due = behind > 2 ? 2.5 + rnd() * 4 : 9 + rnd() * 14;
  };

  return {
    cars: cars as readonly Car[],
    buses: buses as readonly Bus[],
    /** everybody who stands parked */
    parked(): Parked[] {
      const out: Parked[] = [];
      bays.forEach((p) => p.car && out.push(p.car));
      for (const l of lots) for (const p of l.places) if (p.car) out.push(p.car);
      // (one that waits to pull out is among the moving)
      return out.filter((p) => !cars.some((c) => c.ready && c.lot < 0 && bays[c.slot].car === p));
    },
    clock: (): number => clock,
    /** where the ski bus calls, metres along the road: nobody parks there */
    setStops(list: readonly number[]): void {
      road.slots.forEach((b, i) => {
        bays[i].shut = list.some((s) => Math.abs(s - b.s) < 20);
        if (bays[i].shut && bays[i].car && !cars.some((c) => c.ready && c.lot < 0 && c.slot === i)) bays[i].car = null;
      });
    },
    setLots(list: Lot[]): void {
      const key = (l: Lot): string => `${l.x.toFixed(1)},${l.z.toFixed(1)},${l.rot.toFixed(2)},${l.line.length}`;
      if (list.length === lots.length && list.every((l, i) => key(l) === lots[i].key)) {
        list.forEach((l, i) => (lots[i].at.full = l.full));
        return;
      }
      // one built, moved or taken away: whoever was driving to or from one of them is let go
      for (let i = cars.length - 1; i >= 0; i--) if (cars[i].lot >= 0) cars.splice(i, 1);
      const old = lots;
      lots = list.map((l) => {
        const same = old.find((o) => o.key === key(l));
        let join = 0;
        let bd = Infinity;
        for (let q = 0; q < road.n; q++) {
          const d = Math.hypot(road.r[q * 2] - l.line[0], road.r[q * 2 + 1] - l.line[1]);
          if (d < bd) {
            bd = d;
            join = road.at[q];
          }
        }
        if (same) for (const p of same.places) p.held = false;
        const entry = lotEntry(l, l.line);
        return { at: l, key: key(l), join, entry, places: same?.places ?? LOT_SLOTS.map((_, i) => ({ car: null, held: false, shut: entry.shut.has(i) })) };
      });
      if (!old.length) first = true;
    },
    /**
     * `dt` seconds of the game's time; `village`: the share of the places by the village that are
     * taken; `walkers`: four numbers for each person near a road (x, z, and x, z in a moment).
     */
    step(dt: number, hour: number, village: number, walkers: Walkers, want: readonly BusAt[], eye: { x: number; z: number } | null): void {
      const all = Math.min(dt, 1.5);
      clock += dt;
      const n = Math.max(1, Math.ceil(all / 0.12));
      if (dt > 0) {
        keep(all, hour, village, eye);
        blockAfoot(walkers);
        for (let i = 0; i < n; i++) {
          blockAll();
          runBuses(want, all / n);
          drive(all / n);
        }
      } else if (first) keep(0, hour, village, eye);
    },
  };
}
export type Driving = ReturnType<typeof createDriving>;
