import { clamp } from '../core/rng';

const STRIDE = 3;
const NEIGH = [
  1, 0, -1, 0, 0, 1, 0, -1, 1, 1, 1, -1, -1, 1, -1, -1, 2, 1, 2, -1, -2, 1, -2, -1, 1, 2, 1, -2, -1, 2, -1, -2,
];

export interface RouteField {
  dist: Float32Array;
  prev: Int32Array;
  m: number;
  step: number;
  half: number;
}

/**
 * Cost of skiing from every point on the map down to `base`. The cost favours a steady
 * descent at or below `maxGrade` (rise over run), so gentle runs traverse and wind while
 * steep runs go direct. Built by searching uphill from the base.
 */
export function routeField(
  heights: Float32Array,
  n: number,
  cell: number,
  base: { x: number; z: number },
  maxGrade: number,
  avoid: number[] | null,
  /** how much a stretch too flat to glide on costs; raise it to make the route go round flats */
  flatPen = 70,
  /** the pitch or tilt at which the run would be graded a class harder: kept below wherever the mountain allows */
  hardGrade = maxGrade * 1.2,
): RouteField {
  const m = Math.floor((n - 1) / STRIDE) + 1;
  const step = cell * STRIDE;
  const half = ((n - 1) * cell) / 2;
  const H = (i: number, j: number) => heights[j * STRIDE * n + i * STRIDE];
  const toNode = (v: number) => clamp(Math.round((v + half) / step), 3, m - 4);

  const slope = new Float32Array(m * m);
  for (let j = 1; j < m - 1; j++) {
    for (let i = 1; i < m - 1; i++) {
      const gx = (H(i + 1, j) - H(i - 1, j)) / (2 * step);
      const gz = (H(i, j + 1) - H(i, j - 1)) / (2 * step);
      slope[j * m + i] = Math.hypot(gx, gz);
    }
  }

  const extra = new Float32Array(m * m);
  if (avoid) {
    const R = 5;
    for (let p = 0; p < avoid.length; p += 2) {
      const ci = toNode(avoid[p]);
      const cj = toNode(avoid[p + 1]);
      for (let dj = -R; dj <= R; dj++) {
        for (let di = -R; di <= R; di++) {
          const d = Math.hypot(di, dj);
          if (d > R) continue;
          const k = (cj + dj) * m + (ci + di);
          if (k >= 0 && k < m * m) extra[k] = Math.max(extra[k], 2.2 * (1 - d / R));
        }
      }
    }
  }

  const origin = toNode(base.z) * m + toNode(base.x);
  const dist = new Float32Array(m * m).fill(Infinity);
  const prev = new Int32Array(m * m).fill(-1);
  const done = new Uint8Array(m * m);

  // binary heap of node indices keyed by dist
  const heap: number[] = [];
  const push = (v: number) => {
    heap.push(v);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (dist[heap[p]] <= dist[heap[c]]) break;
      const t = heap[p];
      heap[p] = heap[c];
      heap[c] = t;
      c = p;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let p = 0;
      for (;;) {
        const l = p * 2 + 1;
        const r = l + 1;
        let s = p;
        if (l < heap.length && dist[heap[l]] < dist[heap[s]]) s = l;
        if (r < heap.length && dist[heap[r]] < dist[heap[s]]) s = r;
        if (s === p) break;
        const t = heap[p];
        heap[p] = heap[s];
        heap[s] = t;
        p = s;
      }
    }
    return top;
  };

  dist[origin] = 0;
  push(origin);
  while (heap.length > 0) {
    const u = pop();
    if (done[u]) continue;
    done[u] = 1;
    const ui = u % m;
    const uj = (u / m) | 0;
    const hu = H(ui, uj);
    for (let q = 0; q < NEIGH.length; q += 2) {
      const vi = ui + NEIGH[q];
      const vj = uj + NEIGH[q + 1];
      // well inside the map: a run may not leave the resort area
      if (vi < 7 || vj < 7 || vi >= m - 7 || vj >= m - 7) continue;
      const v = vj * m + vi;
      if (done[v]) continue;
      const L = Math.hypot(NEIGH[q], NEIGH[q + 1]) * step;
      // the skier travels v -> u
      const grade = (H(vi, vj) - hu) / L;
      let pen = extra[v];
      if (grade < 0.05) pen += (0.05 - grade) * flatPen;
      // Nothing is graded for a run, so it is graded as the resort will grade it: by its pitch
      // down the line or its tilt across it, whichever is more. On a steep face that makes the
      // diagonal the easiest line, and straight down or straight across the hardest.
      const s = slope[v];
      const cross = Math.sqrt(Math.max(0, s * s - grade * grade));
      const g = Math.max(grade, cross);
      // a liking for the pitch asked for, and a wall where the run would turn a class harder
      if (g > maxGrade) pen += (g - maxGrade) * 4;
      if (g > hardGrade) pen += ((g - hardGrade) * 40) ** 2;
      // other things equal, down the fall line rather than across it
      if (cross > 0.12) pen += (cross - 0.12) * 2.5;
      const nd = dist[u] + L * (1 + pen);
      if (nd < dist[v]) {
        dist[v] = nd;
        prev[v] = u;
        push(v);
      }
    }
  }
  return { dist, prev, m, step, half };
}

/** Cost from a world position down to the base of a field. */
export function routeCost(f: RouteField, x: number, z: number): number {
  const i = clamp(Math.round((x + f.half) / f.step), 3, f.m - 4);
  const j = clamp(Math.round((z + f.half) / f.step), 3, f.m - 4);
  return f.dist[j * f.m + i];
}

/** Follow a field downhill from `start` to its base. Returns flat [x, z, ...] in metres. */
export function extractRoute(f: RouteField, start: { x: number; z: number }): number[] {
  const i = clamp(Math.round((start.x + f.half) / f.step), 3, f.m - 4);
  const j = clamp(Math.round((start.z + f.half) / f.step), 3, f.m - 4);
  const out: number[] = [];
  let cur = j * f.m + i;
  let guard = 0;
  while (cur !== -1 && guard++ < f.m * f.m) {
    out.push((cur % f.m) * f.step - f.half, ((cur / f.m) | 0) * f.step - f.half);
    cur = f.prev[cur];
  }
  return out;
}

/** Chaikin-smooth a polyline and resample it at even spacing. Returns flat [x, z, ...]. */
export function smoothPath(route: number[], spacing: number): number[] {
  let pts = route.slice();
  for (let it = 0; it < 4; it++) {
    const next: number[] = [pts[0], pts[1]];
    for (let p = 0; p < pts.length - 2; p += 2) {
      const ax = pts[p];
      const az = pts[p + 1];
      const bx = pts[p + 2];
      const bz = pts[p + 3];
      next.push(ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25, ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75);
    }
    next.push(pts[pts.length - 2], pts[pts.length - 1]);
    pts = next;
  }
  // extra low-pass to remove the grid staircase
  for (let it = 0; it < 40; it++) {
    const next = pts.slice();
    for (let p = 2; p < pts.length - 2; p += 2) {
      next[p] = (pts[p - 2] + pts[p] * 2 + pts[p + 2]) / 4;
      next[p + 1] = (pts[p - 1] + pts[p + 1] * 2 + pts[p + 3]) / 4;
    }
    pts = next;
  }
  const out: number[] = [pts[0], pts[1]];
  let carry = 0;
  for (let p = 0; p < pts.length - 2; p += 2) {
    const ax = pts[p];
    const az = pts[p + 1];
    const bx = pts[p + 2];
    const bz = pts[p + 3];
    const seg = Math.hypot(bx - ax, bz - az);
    let d = spacing - carry;
    while (d <= seg) {
      const f = d / seg;
      out.push(ax + (bx - ax) * f, az + (bz - az) * f);
      d += spacing;
    }
    carry = (carry + seg) % spacing;
  }
  return out;
}

/**
 * The pitch that grades a stretch of run, samples i0 up to i1: the steepest it holds for 85 m without
 * a let-up, or averages over 150 m. One short roll does not make a run red; a sustained pitch does.
 * The whole run and each stretch of it between junctions are graded by this same measure.
 */
export function gradingPitch(steep: ArrayLike<number>, i0: number, i1: number): number {
  const len = i1 - i0;
  if (len <= 0) return 0;
  const hold = Math.min(14, len);
  let held = 0;
  for (let i = i0; i + hold <= i1; i++) {
    let lowest = Infinity;
    for (let q = i; q < i + hold; q++) if (steep[q] < lowest) lowest = steep[q];
    if (lowest > held) held = lowest;
  }
  const win = Math.min(25, len);
  let mean = 0;
  let sum = 0;
  for (let i = i0; i < i1; i++) {
    sum += steep[i];
    if (i - i0 >= win) sum -= steep[i - win];
    if (i - i0 >= win - 1) mean = Math.max(mean, sum / win);
  }
  return Math.max(held, mean);
}

/** Smooth curve through control points (centripetal Catmull-Rom), as x,z pairs about `step` apart. */
export function splineThrough(points: number[], step: number): number[] {
  const n = points.length / 2;
  if (n < 2) return points.slice();
  const P = (i: number): [number, number] => {
    if (i < 0) return [2 * points[0] - points[2], 2 * points[1] - points[3]];
    if (i >= n) return [2 * points[n * 2 - 2] - points[n * 2 - 4], 2 * points[n * 2 - 1] - points[n * 2 - 3]];
    return [points[i * 2], points[i * 2 + 1]];
  };
  const out: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    const t0 = 0;
    const t1 = t0 + Math.sqrt(Math.hypot(p1[0] - p0[0], p1[1] - p0[1])) + 1e-4;
    const t2 = t1 + Math.sqrt(Math.hypot(p2[0] - p1[0], p2[1] - p1[1])) + 1e-4;
    const t3 = t2 + Math.sqrt(Math.hypot(p3[0] - p2[0], p3[1] - p2[1])) + 1e-4;
    const pieces = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < pieces; k++) {
      const t = t1 + ((t2 - t1) * k) / pieces;
      for (let c = 0; c < 2; c++) {
        const a1 = ((t1 - t) / (t1 - t0)) * p0[c] + ((t - t0) / (t1 - t0)) * p1[c];
        const a2 = ((t2 - t) / (t2 - t1)) * p1[c] + ((t - t1) / (t2 - t1)) * p2[c];
        const a3 = ((t3 - t) / (t3 - t2)) * p2[c] + ((t - t2) / (t3 - t2)) * p3[c];
        const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
        const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
        out.push(((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2);
      }
    }
  }
  out.push(points[n * 2 - 2], points[n * 2 - 1]);
  return out;
}

/** Resample a polyline of x,z pairs at even spacing; the last point is always kept. */
export function resample(pts: number[], spacing: number): number[] {
  const out: number[] = [pts[0], pts[1]];
  let need = spacing;
  for (let p = 0; p < pts.length - 2; p += 2) {
    const ax = pts[p];
    const az = pts[p + 1];
    const bx = pts[p + 2];
    const bz = pts[p + 3];
    const seg = Math.hypot(bx - ax, bz - az);
    let at = 0;
    while (seg - at >= need) {
      at += need;
      const f = at / seg;
      out.push(ax + (bx - ax) * f, az + (bz - az) * f);
      need = spacing;
    }
    need -= seg - at;
  }
  const lx = pts[pts.length - 2];
  const lz = pts[pts.length - 1];
  if (Math.hypot(out[out.length - 2] - lx, out[out.length - 1] - lz) > spacing * 0.35) out.push(lx, lz);
  else {
    out[out.length - 2] = lx;
    out[out.length - 1] = lz;
  }
  return out;
}
