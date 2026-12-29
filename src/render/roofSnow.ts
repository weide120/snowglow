import { MeshBuilder, RGB, SURF, V3, rgb } from './meshBuilder';

/**
 * Snow as it lies on a roof: a thick quilt, rounded off along the eaves and the gables, uneven,
 * hanging a little over the edge, one with the snow of the next slope over the ridge. And the
 * icicles below it. Both are gone when the thaw comes (the material sinks them, see props.ts).
 */

const WHITE = rgb('#f5f8fc');
const SHADE = rgb('#dbe6f3');
const ICE = rgb('#cfe6f5');

/** how thick it lies, and how far in from an edge it is rounded off, m */
const DEEP = 0.62;
const ROUND = 0.75;

const noise = (x: number, y: number, z: number): number => Math.sin(x * 0.83 + z * 0.31 + 1.7) * 0.5 + Math.sin(z * 1.07 - x * 0.42 + y * 0.6 + 4.1) * 0.35 + Math.sin(x * 2.1 + z * 1.9) * 0.15;

/** Places across a width of `len` metres: close together near the two ends, where the snow curves down. */
function marks(len: number, e0: boolean, e1: boolean): number[] {
  const out: number[] = [];
  const rim = [0, 0.1, 0.3, 0.72].filter((v) => v < len * 0.42);
  const from = e0 ? rim : [0];
  const to = e1 ? rim : [0];
  const a = from[from.length - 1];
  const b = len - to[to.length - 1];
  out.push(...from);
  const n = Math.max(1, Math.round((b - a) / 1.5));
  for (let i = 1; i < n; i++) out.push(a + ((b - a) * i) / n);
  for (let i = to.length - 1; i >= 0; i--) out.push(len - to[i]);
  return out.map((v) => v / len);
}

/**
 * Snow on one slope of a roof. `pts` go round the slope (convex, all in one plane whose upward
 * normal is `n`); `open[i]` says whether the edge from point i to the next is an outer edge, where
 * the snow ends, or one it shares with the next slope, where it goes on.
 */
export function snowQuilt(b: MeshBuilder, pts: V3[], n: V3, open: boolean[], deep = DEEP): void {
  // level along the slope, and up it
  const hl = Math.hypot(n[0], n[2]) || 1;
  const e1: V3 = [n[2] / hl, 0, -n[0] / hl];
  const e2: V3 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  const s = e2[1] < 0 ? -1 : 1;
  const o = pts[0];
  const to2 = (p: V3): [number, number] => {
    const d: V3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    return [d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2], s * (d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2])];
  };
  const poly: [number, number][] = [];
  const outer: boolean[] = [];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.03) return;
    poly.push(to2(p));
    outer.push(open[i]);
  });
  if (poly.length < 3) return;
  const m = poly.length;
  /** how far inside each edge a place is */
  const cx = poly.reduce((a, p) => a + p[0], 0) / m;
  const cy = poly.reduce((a, p) => a + p[1], 0) / m;
  const lines = poly.map((p, i) => {
    const q = poly[(i + 1) % m];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    let nx = -(q[1] - p[1]) / l;
    let ny = (q[0] - p[0]) / l;
    if ((cx - p[0]) * nx + (cy - p[1]) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    return { nx, ny, c: -(p[0] * nx + p[1] * ny), outer: outer[i] };
  });
  const at = (u: number, v: number): V3 => [o[0] + e1[0] * u + s * e2[0] * v, o[1] + e1[1] * u + s * e2[1] * v, o[2] + e1[2] * u + s * e2[2] * v];
  const high = (u: number, v: number): { h: number; ridge: number } => {
    let edge = Infinity;
    let ridge = Infinity;
    for (const l of lines) {
      const d = Math.max(0, u * l.nx + v * l.ny + l.c);
      if (l.outer) edge = Math.min(edge, d);
      else ridge = Math.min(ridge, d);
    }
    const t = 1 - Math.min(1, edge / ROUND);
    const p = at(u, v);
    const near = Math.exp(-((ridge / 0.55) ** 2));
    return { h: deep * (0.1 + 0.9 * Math.sqrt(Math.max(0, 1 - t * t))) * (0.88 + 0.24 * noise(p[0], p[1], p[2])) - near * 0.16 * deep, ridge: near };
  };
  /** a place on the snow: straight up from the roof, so that two slopes meet over their ridge */
  const top = (u: number, v: number): V3 => {
    const p = at(u, v);
    return [p[0], p[1] + high(u, v).h / Math.max(0.5, n[1]), p[2]];
  };
  const normal = (u: number, v: number): V3 => {
    const e = 0.12;
    const a = top(u - e, v);
    const c = top(u + e, v);
    const d = top(u, v - e);
    const f = top(u, v + e);
    const x: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const y: V3 = [f[0] - d[0], f[1] - d[1], f[2] - d[2]];
    let r: V3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    if (r[1] < 0) r = [-r[0], -r[1], -r[2]];
    const l = Math.hypot(r[0], r[1], r[2]) || 1;
    // (rounded over the ridge)
    const w = high(u, v).ridge * 0.75;
    const q: V3 = [(r[0] / l) * (1 - w), (r[1] / l) * (1 - w) + w, (r[2] / l) * (1 - w)];
    const k = Math.hypot(q[0], q[1], q[2]) || 1;
    return [q[0] / k, q[1] / k, q[2] / k];
  };
  // rows from the eave to the ridge, each from one side of the slope to the other
  const v0 = Math.min(...poly.map((p) => p[1]));
  const v1 = Math.max(...poly.map((p) => p[1]));
  const lowOpen = lines.some((l) => l.outer && l.ny > 0.9);
  const rows = marks(v1 - v0, lowOpen, false).map((f) => v0 + (v1 - v0) * f);
  // (a row where the outline bends, or its corner would be cut off)
  for (const p of poly) if (!rows.some((r) => Math.abs(r - p[1]) < 0.04)) rows.push(p[1]);
  rows.sort((a, c) => a - c);
  const span = (v: number): [number, number] => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < m; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % m];
      const y0 = Math.min(p[1], q[1]);
      const y1 = Math.max(p[1], q[1]);
      if (v < y0 - 1e-4 || v > y1 + 1e-4) continue;
      const us = y1 - y0 < 1e-4 ? [p[0], q[0]] : [p[0] + ((q[0] - p[0]) * (Math.min(y1, Math.max(y0, v)) - p[1])) / (q[1] - p[1])];
      for (const u of us) {
        lo = Math.min(lo, u);
        hi = Math.max(hi, u);
      }
    }
    return [lo, hi];
  };
  let wide = 0;
  for (const v of rows) wide = Math.max(wide, span(v)[1] - span(v)[0]);
  const cols = marks(wide, lines.some((l) => l.outer && l.nx > 0.5), lines.some((l) => l.outer && l.nx < -0.5));
  const was = { surf: b.surf, snow: b.forceSnow };
  b.surf = SURF.plain;
  b.forceSnow = 2;
  const grid = rows.map((v) => {
    const [lo, hi] = span(v);
    return cols.map((f) => {
      const u = lo + (hi - lo) * f;
      return { p: top(u, v), n: normal(u, v), low: at(u, v) };
    });
  });
  const J = cols.length - 1;
  for (let i = 0; i + 1 < rows.length; i++) {
    for (let j = 0; j < J; j++) {
      const a = grid[i][j];
      const c = grid[i][j + 1];
      const d = grid[i + 1][j + 1];
      const e = grid[i + 1][j];
      b.smooth(a.p, c.p, d.p, a.n, c.n, d.n, WHITE, WHITE, WHITE);
      b.smooth(a.p, d.p, e.p, a.n, d.n, e.n, WHITE, WHITE, WHITE);
    }
  }
  // the face of the snow at its rim, down to the roof
  const face = (a: { p: V3; low: V3 }, c: { p: V3; low: V3 }, out: V3): void => b.quad(a.low, c.low, c.p, a.p, SHADE, out);
  const mid = at(cx, cy);
  const away = (p: V3): V3 => [p[0] - mid[0], 0, p[2] - mid[2]];
  for (let j = 0; j < J; j++) if (lowOpen) face(grid[0][j], grid[0][j + 1], [-s * e2[0], 0, -s * e2[2]]);
  for (let i = 0; i + 1 < rows.length; i++) for (const j of [0, J]) face(grid[i][j], grid[i + 1][j], away(grid[i][j].p));
  b.surf = was.surf;
  b.forceSnow = was.snow;
}

/** Icicles along an eave from p to q: in clusters, long ones among short. `seed` sets which. */
export function icicles(b: MeshBuilder, p: V3, q: V3, seed: number, much = 1): void {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  if (len < 1) return;
  const was = { surf: b.surf, snow: b.forceSnow };
  b.surf = SURF.paint;
  b.forceSnow = 2;
  const hash = (i: number, k: number): number => {
    const v = Math.sin(i * 127.1 + k * 311.7 + seed * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const n = Math.floor(len / 0.3);
  for (let i = 0; i < n; i++) {
    const f = (i + 0.2 + hash(i, 1) * 0.6) / n;
    // (some stretches have many, some none)
    const many = 0.5 + 0.5 * Math.sin(f * len * 0.9 + seed * 2.3);
    if (hash(i, 2) > many * 0.95 * much) continue;
    const l = 0.14 + hash(i, 3) ** 2.2 * 0.75 * (0.4 + many);
    const r = 0.035 + l * 0.05;
    const x = p[0] + (q[0] - p[0]) * f;
    const y = p[1] + (q[1] - p[1]) * f;
    const z = p[2] + (q[2] - p[2]) * f;
    const tip: V3 = [x, y - l, z];
    const c: V3[] = [0, 1, 2].map((k) => [x + Math.cos(k * 2.094 + i) * r, y, z + Math.sin(k * 2.094 + i) * r]);
    for (let k = 0; k < 3; k++) {
      const a = c[k];
      const d = c[(k + 1) % 3];
      b.tri(a, d, tip, WHITE, WHITE, ICE, [(a[0] + d[0]) / 2 - x, 0.05, (a[2] + d[2]) / 2 - z]);
    }
  }
  b.surf = was.surf;
  b.forceSnow = was.snow;
}

/** A heap of shovelled snow on the ground: `r` across, `h` high. */
export function snowHeap(b: MeshBuilder, x: number, y: number, z: number, r: number, h: number, turn = 0): void {
  const was = { surf: b.surf, snow: b.forceSnow };
  b.surf = SURF.plain;
  b.forceSnow = 2;
  const c: RGB = WHITE;
  const n = 8;
  const ring = (f: number, up: number): { p: V3; n: V3 }[] =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 + turn;
      const q = r * f * (0.82 + 0.18 * Math.sin(a * 2 + turn * 3) + 0.1 * Math.sin(a * 3 + 1));
      const l = Math.hypot(1, 0.9);
      return { p: [x + Math.cos(a) * q, y + h * up, z + Math.sin(a) * q * 0.8], n: [(Math.cos(a) * f) / l, 1 - f * 0.55, (Math.sin(a) * f) / l] };
    });
  const rings = [ring(1, -0.35), ring(0.8, 0.45), ring(0.42, 0.9)];
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [a, d, e, f] = [rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]];
      b.smooth(a.p, d.p, e.p, a.n, d.n, e.n, c, c, c);
      b.smooth(a.p, e.p, f.p, a.n, e.n, f.n, c, c, c);
    }
  }
  const tip: V3 = [x, y + h, z];
  for (let i = 0; i < n; i++) {
    const a = rings[2][i];
    const d = rings[2][(i + 1) % n];
    b.smooth(a.p, d.p, tip, a.n, d.n, [0, 1, 0], c, c, c);
  }
  b.surf = was.surf;
  b.forceSnow = was.snow;
}

/** A cushion of snow along a ledge that runs in x: rounded over from its back edge to its front, and at its ends. */
export function snowCushion(b: MeshBuilder, x0: number, x1: number, y: number, z0: number, z1: number, h: number): void {
  const was = { surf: b.surf, snow: b.forceSnow };
  b.surf = SURF.plain;
  b.forceSnow = 2;
  const cz = (z0 + z1) / 2;
  const hz = (z1 - z0) / 2;
  const e = Math.min(0.22, (x1 - x0) / 4);
  const at = (k: number, i: number): { p: V3; n: V3 } => {
    // (k: along it, i: over it)
    const x = [x0, x0 + e, x1 - e, x1][k];
    const end = k === 0 || k === 3 ? 0.55 : 1;
    const a = (i / 5) * Math.PI;
    return { p: [x, y + Math.sin(a) * h * end, cz - Math.cos(a) * hz], n: [k === 0 ? -0.7 : k === 3 ? 0.7 : 0, Math.sin(a) + 0.15, -Math.cos(a) * 0.8] };
  };
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < 5; i++) {
      const [a, c, d, f] = [at(k, i), at(k + 1, i), at(k + 1, i + 1), at(k, i + 1)];
      b.smooth(a.p, c.p, d.p, a.n, c.n, d.n, WHITE, WHITE, WHITE);
      b.smooth(a.p, d.p, f.p, a.n, d.n, f.n, WHITE, WHITE, WHITE);
    }
  }
  for (const k of [0, 3]) for (let i = 0; i < 5; i++) b.tri([[x0, x1][k / 3], y, cz], at(k, i).p, at(k, i + 1).p, WHITE, WHITE, WHITE, [k ? 1 : -1, 0, 0]);
  b.surf = was.surf;
  b.forceSnow = was.snow;
}
