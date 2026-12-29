import type { World } from './terrain';

/**
 * The valley road as everything that touches it sees it: how far along each of its points lies, how
 * high its surface is, and where it widens to a strip for parked cars. The road's picture, the cars
 * and the ground that is kept free of grass all read it here.
 *
 * `o` is always metres off the middle line, positive to the right of someone going up the line.
 */
/** Half the width of the carriageway, m. */
export const ROAD_HALF = 4.2;
/** How far beyond the carriageway the strip for parked cars reaches, m. */
export const BAY = 4.4;
/** How high the tarmac lies over the ground. */
export const ROAD_LIFT = 0.32;
/** From the middle line to a parked car's middle; and from one parked car to the next. */
export const BAY_MIDDLE = 6.45;
export const BAY_LONG = 7.7;

export interface BaySlot {
  s: number;
  /** +1: on the right for those going up the line, -1: on the other side */
  side: 1 | -1;
}

export interface Roadway {
  r: number[];
  n: number;
  at: Float32Array;
  total: number;
  /** where along it people get out: the place nearest the village */
  stop: number;
  /** per point: how far it is widened, m, on the right [0] and on the left [1] */
  wide: [Float32Array, Float32Array];
  slots: BaySlot[];
  /** the place `s` along and `o` across: where it is, how high the tarmac is, and the way the road runs */
  point(s: number, o: number, out: { x: number; y: number; z: number; tx: number; tz: number }): void;
  /** how high the tarmac is `o` off the middle at point i */
  height(i: number, o: number): number;
}

const made = new WeakMap<World, Roadway | null>();

export function roadwayOf(world: World): Roadway | null {
  let w = made.get(world);
  if (w === undefined) made.set(world, (w = lay(world)));
  return w;
}

function lay(world: World): Roadway | null {
  const r = world.road;
  const n = r.length / 2;
  if (n < 40) return null;
  const at = new Float32Array(n);
  for (let i = 1; i < n; i++) at[i] = at[i - 1] + Math.hypot(r[i * 2] - r[i * 2 - 2], r[i * 2 + 1] - r[i * 2 - 1]);
  const total = at[n - 1];
  let stop = 0;
  let nd = Infinity;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(r[i * 2] - world.village.x, r[i * 2 + 1] - world.village.z);
    if (d < nd) {
      nd = d;
      stop = at[i];
    }
  }
  const mid = new Float32Array(n);
  for (let i = 0; i < n; i++) mid[i] = world.heightAt(r[i * 2], r[i * 2 + 1]);
  const edge: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
  const level: [Uint8Array, Uint8Array] = [new Uint8Array(n), new Uint8Array(n)];
  const tangent = (i: number): [number, number] => {
    const a = Math.max(0, i - 1);
    const c = Math.min(n - 1, i + 1);
    const tx = r[c * 2] - r[a * 2];
    const tz = r[c * 2 + 1] - r[a * 2 + 1];
    const l = Math.hypot(tx, tz) || 1;
    return [tx / l, tz / l];
  };
  const out = ROAD_HALF + BAY;
  for (let i = 0; i < n; i++) {
    const [tx, tz] = tangent(i);
    const a = Math.max(0, i - 2);
    const c = Math.min(n - 1, i + 2);
    const grade = Math.abs(mid[c] - mid[a]) / Math.max(1, at[c] - at[a]);
    for (const k of [0, 1] as const) {
      const o = k ? -out : out;
      const g = world.heightAt(r[i * 2] - tz * o, r[i * 2 + 1] + tx * o) - mid[i];
      edge[k][i] = mid[i] + Math.max(-0.6, Math.min(0.6, g));
      // cars are left only where it is near enough level, on the stretch below the village
      const d = Math.abs(at[i] - stop);
      level[k][i] = world.arrival === 'village' && Math.abs(g) < 0.75 && grade < 0.09 && d < 238 && at[i] > 24 && at[i] < total - 24 ? 1 : 0;
    }
  }
  // widened in one go, not here and there: a stretch shorter than four cars is left as road
  const wide: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
  const slots: BaySlot[] = [];
  for (const k of [0, 1] as const) {
    for (let i = 0; i < n; ) {
      if (!level[k][i]) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < n && level[k][j + 1]) j++;
      const long = at[j] - at[i];
      if (long > BAY_LONG * 4 + 12) {
        for (let q = i; q <= j; q++) wide[k][q] = BAY * Math.min(1, Math.min(at[q] - at[i], at[j] - at[q]) / 9);
        const count = Math.floor((long - 24) / BAY_LONG);
        const from = at[i] + (long - count * BAY_LONG) / 2;
        for (let q = 0; q < count; q++) {
          // (before the village the strip is the bus stop)
          const s = from + (q + 0.5) * BAY_LONG;
          if (Math.abs(s - stop) > 21) slots.push({ s, side: k ? -1 : 1 });
        }
      }
      i = j + 1;
    }
  }
  const height = (i: number, o: number): number => {
    const k = o >= 0 ? 0 : 1;
    const f = Math.max(0, Math.min(1, (Math.abs(o) - ROAD_HALF) / BAY));
    return mid[i] + (edge[k][i] - mid[i]) * f + ROAD_LIFT;
  };
  return {
    r,
    n,
    at,
    total,
    stop,
    wide,
    slots,
    height,
    point(s, o, p) {
      const c = Math.max(0, Math.min(total - 0.01, s));
      let i = Math.min(n - 2, Math.floor((c / total) * (n - 1)));
      while (i > 0 && at[i] > c) i--;
      while (i < n - 2 && at[i + 1] < c) i++;
      const f = (c - at[i]) / Math.max(0.01, at[i + 1] - at[i]);
      // (the way it runs, turned evenly from one point to the next, so that nothing on it jerks round)
      const [ax, az] = tangent(i);
      const [bx, bz] = tangent(i + 1);
      const tx = ax + (bx - ax) * f;
      const tz = az + (bz - az) * f;
      const l = Math.hypot(tx, tz) || 1;
      p.tx = tx / l;
      p.tz = tz / l;
      p.x = r[i * 2] + (r[i * 2 + 2] - r[i * 2]) * f - p.tz * o;
      p.z = r[i * 2 + 1] + (r[i * 2 + 3] - r[i * 2 + 1]) * f + p.tx * o;
      p.y = height(i, o) + (height(i + 1, o) - height(i, o)) * f;
    },
  };
}
