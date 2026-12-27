import { LIFT_TYPES } from './liftTypes';
import { LiftPlan, cableSag } from './resort';

/** The cable of a lift as a chain of points: what the carriers travel along and what gets drawn. */
export interface LiftLine {
  /** x, y, z of the cable's centre line every couple of metres, base to top */
  pos: Float32Array;
  /** unit tangent on the map (x, z) at each sample */
  tan: Float32Array;
  /** distance along the cable to each sample */
  cum: Float32Array;
  count: number;
  total: number;
  /** sample index of every support: station wheels and tower tops, in order */
  knots: number[];
  /** distance along the cable at each station */
  stationAt: number[];
}

/** How far before and after an angle station the cable leaves its straight line to go round the sheaves. */
const TURN = 7;

/**
 * Walk the cable from the base station over every tower to the top, hanging between supports,
 * and rounding the corner at each angle station.
 */
export function sampleLiftLine(pl: LiftPlan, step = 2): LiftLine {
  const t = LIFT_TYPES[pl.type];
  type P = [number, number, number];
  const out: number[] = [];
  const knots: number[] = [];
  const stationIdx: number[] = [];
  const push = (p: P) => out.push(p[0], p[1], p[2]);
  const m = pl.stations.length;
  let tw = 0;
  for (let s = 0; s < m - 1; s++) {
    const a = pl.stations[s];
    const b = pl.stations[s + 1];
    const sup: P[] = [[a.x, a.y + t.cableHeight, a.z]];
    for (let k = 0; k < (pl.spans[s] ?? 0); k++, tw++) {
      const o = pl.towers[tw];
      sup.push([o.x, o.y + o.height, o.z]);
    }
    sup.push([b.x, b.y + t.cableHeight, b.z]);
    for (let i = 0; i < sup.length - 1; i++) {
      const p = sup[i];
      const q = sup[i + 1];
      const span = Math.hypot(q[0] - p[0], q[2] - p[2]);
      const sag = cableSag(span);
      const n = Math.max(3, Math.round(span / step));
      // at an angle station the straight stretch stops short and the corner is rounded
      const f0 = s > 0 && i === 0 ? Math.min(0.45, TURN / span) : 0;
      const f1 = s < m - 2 && i === sup.length - 2 ? 1 - Math.min(0.45, TURN / span) : 1;
      const at = (f: number): P => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f - sag * 4 * f * (1 - f), p[2] + (q[2] - p[2]) * f];
      if (s === 0 && i === 0) {
        stationIdx.push(0);
        knots.push(0);
        push(at(0));
      } else if (f0 > 0) {
        // the rounded corner from the end of the last stretch, round the station, to here
        const from: P = [out[out.length - 3], out[out.length - 2], out[out.length - 1]];
        const to = at(f0);
        for (let k = 1; k <= 6; k++) {
          const u = k / 6;
          const w0 = (1 - u) * (1 - u);
          const w1 = 2 * u * (1 - u);
          const w2 = u * u;
          push([from[0] * w0 + p[0] * w1 + to[0] * w2, from[1] * w0 + p[1] * w1 + to[1] * w2, from[2] * w0 + p[2] * w1 + to[2] * w2]);
          if (k === 3) {
            stationIdx.push(out.length / 3 - 1);
            knots.push(out.length / 3 - 1);
          }
        }
      }
      for (let k = 1; k <= n; k++) {
        const f = f0 + ((f1 - f0) * k) / n;
        push(at(f));
      }
      if (f1 === 1) knots.push(out.length / 3 - 1);
    }
  }
  stationIdx.push(out.length / 3 - 1);

  const count = out.length / 3;
  const pos = new Float32Array(out);
  const cum = new Float32Array(count);
  const tan = new Float32Array(count * 2);
  for (let i = 1; i < count; i++) cum[i] = cum[i - 1] + Math.hypot(pos[i * 3] - pos[i * 3 - 3], pos[i * 3 + 1] - pos[i * 3 - 2], pos[i * 3 + 2] - pos[i * 3 - 1]);
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(count - 1, i + 1);
    const dx = pos[b * 3] - pos[a * 3];
    const dz = pos[b * 3 + 2] - pos[a * 3 + 2];
    const l = Math.hypot(dx, dz) || 1;
    tan[i * 2] = dx / l;
    tan[i * 2 + 1] = dz / l;
  }
  return { pos, tan, cum, count, total: cum[count - 1] ?? 0, knots, stationAt: stationIdx.map((i) => cum[i]) };
}

/** Point and map heading at a distance along the cable. `out` gets x, y, z, tx, tz. */
export function lineAt(line: LiftLine, dist: number, out: Float32Array | number[]): void {
  const { pos, tan, cum, count } = line;
  let lo = 0;
  let hi = count - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= dist) lo = mid;
    else hi = mid;
  }
  const f = Math.min(1, Math.max(0, (dist - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo])));
  out[0] = pos[lo * 3] + (pos[hi * 3] - pos[lo * 3]) * f;
  out[1] = pos[lo * 3 + 1] + (pos[hi * 3 + 1] - pos[lo * 3 + 1]) * f;
  out[2] = pos[lo * 3 + 2] + (pos[hi * 3 + 2] - pos[lo * 3 + 2]) * f;
  out[3] = tan[lo * 2] + (tan[hi * 2] - tan[lo * 2]) * f;
  out[4] = tan[lo * 2 + 1] + (tan[hi * 2 + 1] - tan[lo * 2 + 1]) * f;
}
