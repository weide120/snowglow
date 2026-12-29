import { HOUSE_SCALE, House, HouseBlock, houseLocal, houseParts } from './houses';
import { mulberry32 } from '../core/rng';
import type { World } from './terrain';

/**
 * The village's lanes: a square before the church, and ways from it to the road, to the foot of the
 * first lift and to every front door, going round the houses and joining where they can. Worked out
 * once for a mountain, together with the way each house looks: its front is turned to the lane it
 * stands on. The ground is painted from this, the villagers walk on it, and the lamps stand along it.
 */

/** One lane: its middle line as x,z pairs, and half its width, m. */
export interface Lane {
  pts: number[];
  half: number;
}

export interface VillageLanes {
  lanes: Lane[];
  /** the open place before the church, or none where there is no room for one */
  square: { x: number; z: number; r: number } | null;
  /** places along the lanes, about two and a half metres apart, as x,z pairs; and the places each is joined to */
  nodes: number[];
  joined: number[][];
  /** by house: the place before its front door (-1: no lane leads there) */
  doors: number[];
  /** the places round the square's middle */
  ring: number[];
}

const CELL = 2.5;
/** clear ground kept between the middle of a lane and a wall, m */
const CLEAR = 2.2;
/** how far out from the wall the steps before a front door reach, in the house's own metres */
export const STEPS = 1.6;

/** The church in its own plan: the nave and the tower. */
const CHURCH: { x0: number; x1: number; z0: number; z1: number }[] = [
  { x0: -4.4, x1: 4.4, z0: -9.2, z1: 9.2 },
  { x0: -2.7, x1: 2.7, z0: 7.8, z1: 13.2 },
];
/** its door, in the front of the tower */
const CHURCH_DOOR = 13.1;

type Block = Pick<HouseBlock, 'x0' | 'x1' | 'z0' | 'z1'>;
export const blocksOf = (h: House): Block[] => (h.role === 'church' ? CHURCH : houseParts(h).blocks);
/** Where a house's front door is, in its own plan. */
export const doorOf = (h: House): [number, number] => {
  if (h.role === 'church') return [0, CHURCH_DOOR];
  const p = houseParts(h);
  return [p.doorX, p.doorZ];
};

/** How far a place is from a house's walls, m (0 inside). */
export function fromWalls(h: House, x: number, z: number, blocks: Block[] = blocksOf(h)): number {
  const c = Math.cos(h.rot);
  const s = Math.sin(h.rot);
  const dx = (x - h.x) / HOUSE_SCALE;
  const dz = (z - h.z) / HOUSE_SCALE;
  const u = dx * c - dz * s;
  const v = dx * s + dz * c;
  let best = Infinity;
  for (const b of blocks) best = Math.min(best, Math.hypot(Math.max(0, b.x0 - u, u - b.x1), Math.max(0, b.z0 - v, v - b.z1)));
  return best * HOUSE_SCALE;
}

/** A heap of places by how far they are. */
class Heap {
  private at: number[] = [];
  private key: number[] = [];
  get size(): number {
    return this.at.length;
  }
  push(i: number, k: number): void {
    const { at, key } = this;
    let n = at.length;
    at.push(i);
    key.push(k);
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (key[p] <= k) break;
      at[n] = at[p];
      key[n] = key[p];
      n = p;
    }
    at[n] = i;
    key[n] = k;
  }
  pop(): [number, number] {
    const { at, key } = this;
    const top: [number, number] = [at[0], key[0]];
    const i = at.pop()!;
    const k = key.pop()!;
    const len = at.length;
    if (len) {
      let n = 0;
      for (;;) {
        let c = n * 2 + 1;
        if (c >= len) break;
        if (c + 1 < len && key[c + 1] < key[c]) c++;
        if (key[c] >= k) break;
        at[n] = at[c];
        key[n] = key[c];
        n = c;
      }
      at[n] = i;
      key[n] = k;
    }
    return top;
  }
}

/** The way along the lanes from one place to another, as places; none where the way is barred. */
export function wayAlong(L: VillageLanes, from: number, to: number, barred?: Uint8Array | null): number[] | null {
  const n = L.joined.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap = new Heap();
  dist[from] = 0;
  heap.push(from, 0);
  while (heap.size) {
    const [i, d] = heap.pop();
    if (d > dist[i]) continue;
    if (i === to) break;
    for (const j of L.joined[i]) {
      if (barred && barred[j]) continue;
      const nd = d + Math.hypot(L.nodes[j * 2] - L.nodes[i * 2], L.nodes[j * 2 + 1] - L.nodes[i * 2 + 1]);
      if (nd < dist[j]) {
        dist[j] = nd;
        prev[j] = i;
        heap.push(j, nd);
      }
    }
  }
  if (dist[to] === Infinity) return null;
  const out = [to];
  while (out[out.length - 1] !== from) out.push(prev[out[out.length - 1]]);
  return out.reverse();
}

/** How far a place is from the nearest point of a line of x,z pairs. */
export function fromLine(pts: ArrayLike<number>, x: number, z: number, step = 2): number {
  let best = Infinity;
  for (let i = 0; i + step + 1 < pts.length; i += step) {
    const dx = pts[i + step] - pts[i];
    const dz = pts[i + step + 1] - pts[i + 1];
    const f = Math.max(0, Math.min(1, ((x - pts[i]) * dx + (z - pts[i + 1]) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - pts[i] - dx * f, z - pts[i + 1] - dz * f));
  }
  return best;
}

/** Lay out the lanes, and turn the houses to them (all but the church and the lodge, which keep the way they look). */
export function layoutLanes(world: World, all: House[]): VillageLanes | null {
  const houses = all.filter((h) => h.place !== 'lone');
  const church = houses.find((h) => h.role === 'church');
  if (!church || houses.length < 4) return null;
  const rnd = mulberry32(world.seed * 71 + 13);
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  const grow = (x: number, z: number, r: number): void => {
    x0 = Math.min(x0, x - r);
    z0 = Math.min(z0, z - r);
    x1 = Math.max(x1, x + r);
    z1 = Math.max(z1, z + r);
  };
  for (const h of houses) grow(h.x, h.z, h.r + 24);
  // the road, where it passes near enough for the village to have a lane down to it
  const road: number[] = [];
  let near = Infinity;
  for (let i = 0; i + 1 < world.road.length; i += 2) near = Math.min(near, Math.hypot(world.road[i] - church.x, world.road[i + 1] - church.z));
  if (near < 260) {
    for (let i = 0; i + 1 < world.road.length; i += 2) {
      const d = Math.hypot(world.road[i] - church.x, world.road[i + 1] - church.z);
      if (d < near + 90) road.push(world.road[i], world.road[i + 1]);
      if (d < near + 12) grow(world.road[i], world.road[i + 1], 12);
    }
  }
  const w = Math.ceil((x1 - x0) / CELL);
  const d = Math.ceil((z1 - z0) / CELL);
  const N = w * d;
  const xOf = (k: number): number => x0 + ((k % w) + 0.5) * CELL;
  const zOf = (k: number): number => z0 + (Math.floor(k / w) + 0.5) * CELL;
  const cellAt = (x: number, z: number): number => Math.max(0, Math.min(d - 1, Math.floor((z - z0) / CELL))) * w + Math.max(0, Math.min(w - 1, Math.floor((x - x0) / CELL)));

  // what a metre of lane costs on this ground, whatever stands there: Infinity where none may go
  const lb = world.starter.liftBase;
  const up = world.uphill;
  const inValley = !world.hamlet;
  const base = new Float32Array(N);
  const toRoad = new Float32Array(N).fill(Infinity);
  for (let k = 0; k < N; k++) {
    const x = xOf(k);
    const z = zOf(k);
    const pi = Math.round((z + world.size / 2) / world.cell) * world.grid + Math.round((x + world.size / 2) / world.cell);
    let c = 1 + world.slopeAt(x, z) * 5 + (world.padCover[pi] < 0.3 ? 1 : 0);
    // (only by the lake itself: the valley floor elsewhere may lie lower than its water)
    if (((x - world.lake.x) / (world.lake.rx * 1.4)) ** 2 + ((z - world.lake.z) / (world.lake.rz * 1.4)) ** 2 < 1 && world.heightAt(x, z) < world.lake.level + 1.2) c = Infinity;
    if (road.length) {
      toRoad[k] = fromLine(road, x, z);
      if (toRoad[k] < 6.4) c = Infinity;
    }
    if (inValley && Math.hypot(x - lb.x - up.x * 20, z - lb.z - up.z * 20) < 44) c = Infinity;
    base[k] = c;
  }
  if (inValley) {
    // (not along the runs the mountain begins with)
    for (const run of world.starter.runs) for (let k = 0; k < N; k++) if (base[k] < Infinity && fromLine(run.points, xOf(k), zOf(k)) < run.width / 2 + 3) base[k] += 7;
  }

  // the square: before the church door if there is room, or as near to it as there is
  const [cdx, cdz] = houseLocal(church, 0, CHURCH_DOOR);
  const fx = Math.sin(church.rot);
  const fz = Math.cos(church.rot);
  let square: VillageLanes['square'] = null;
  for (const r of [11, 9.5, 8, 6.5]) {
    let best = Infinity;
    for (let out = r + 2; out <= r + 16; out += 2) {
      for (let a = -1.5; a <= 1.5; a += 0.15) {
        const sx = cdx + (fx * Math.cos(a) - fz * Math.sin(a)) * out;
        const sz = cdz + (fz * Math.cos(a) + fx * Math.sin(a)) * out;
        if (houses.some((h) => (h === church ? fromWalls(h, sx, sz) < r + 1.5 : Math.hypot(h.x - sx, h.z - sz) < h.r * 0.92 + r))) continue;
        let bad = false;
        for (let q = 0; q < 8 && !bad; q++) {
          const k = cellAt(sx + Math.cos((q * Math.PI) / 4) * r, sz + Math.sin((q * Math.PI) / 4) * r);
          bad = !(base[k] < 3);
        }
        if (bad) continue;
        const score = out + Math.abs(a) * 9;
        if (score < best) {
          best = score;
          square = { x: sx, z: sz, r };
        }
      }
    }
    if (square) break;
  }
  const sq = square as VillageLanes['square'];
  const rootX = sq ? sq.x : cdx + fx * 4;
  const rootZ = sq ? sq.z : cdz + fz * 4;

  /** The cheapest ways from the roots over the ground: how far each cell is, and the cell before it. Stops at the first cell `until` takes. */
  const STEP: [number, number, number][] = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) STEP.push([a, b, Math.hypot(a, b) * CELL]);
  const spread = (roots: number[], cost: Float32Array, until?: (k: number) => boolean): { dist: Float32Array; prev: Int32Array; hit: number } => {
    const dist = new Float32Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const heap = new Heap();
    for (const k of roots) {
      dist[k] = 0;
      heap.push(k, 0);
    }
    let hit = -1;
    while (heap.size) {
      const [k, dd] = heap.pop();
      if (dd > dist[k] + 1e-3) continue;
      if (until && until(k)) {
        hit = k;
        break;
      }
      const i = k % w;
      const j = Math.floor(k / w);
      for (const [a, b, l] of STEP) {
        if (i + a < 0 || i + a >= w || j + b < 0 || j + b >= d) continue;
        const q = k + b * w + a;
        const nd = dd + l * cost[q];
        if (nd < dist[q]) {
          dist[q] = nd;
          prev[q] = k;
          heap.push(q, nd);
        }
      }
    }
    return { dist, prev, hit };
  };

  // first with the houses as round plots, to learn which way each should look
  {
    const cost = base.slice();
    for (const h of houses) {
      for (let k = 0; k < N; k++) {
        const e = h === church || h.role === 'lodge' ? fromWalls(h, xOf(k), zOf(k)) - 1 : Math.hypot(xOf(k) - h.x, zOf(k) - h.z) - h.r * 0.85;
        if (e < 0) cost[k] = Infinity;
        else if (e < 3) cost[k] += 2;
      }
    }
    const { dist, prev } = spread([cellAt(rootX, rootZ)], cost);
    const used = new Map<number, number>();
    const ways = houses.map((h) => {
      let best = -1;
      for (let q = 0; q < 32; q++) {
        const a = (q / 32) * Math.PI * 2;
        const k = cellAt(h.x + Math.cos(a) * (h.r + 3), h.z + Math.sin(a) * (h.r + 3));
        if (dist[k] < Infinity && (best < 0 || dist[k] < dist[best])) best = k;
      }
      const way: number[] = [];
      for (let k = best; k >= 0; k = prev[k]) way.push(k);
      for (const k of way) used.set(k, (used.get(k) ?? 0) + 1);
      return way;
    });
    houses.forEach((h, i) => {
      if (h === church || h.role === 'lodge' || !ways[i].length) return;
      let tx = xOf(ways[i][0]);
      let tz = zOf(ways[i][0]);
      const own = new Set(ways[i]);
      // a lane others use too, if it passes the house: its front to that
      let bestD = h.r + 9;
      for (const [k, n] of used) {
        if (own.has(k) && n < 2) continue;
        const e = Math.hypot(xOf(k) - h.x, zOf(k) - h.z);
        if (e < bestD) {
          bestD = e;
          tx = xOf(k);
          tz = zOf(k);
        }
      }
      h.rot = Math.atan2(tx - h.x, tz - h.z) + (rnd() - 0.5) * 0.12;
    });
  }

  // then in earnest: round the walls as they now stand, to each door
  const cost = base;
  for (const h of houses) {
    const blocks = blocksOf(h);
    for (let k = 0; k < N; k++) {
      if (Math.hypot(xOf(k) - h.x, zOf(k) - h.z) > h.r + 12) continue;
      const e = fromWalls(h, xOf(k), zOf(k), blocks);
      if (e < CLEAR - 0.6) cost[k] = Infinity;
      else if (e < CLEAR + 2) cost[k] += 1.5;
    }
  }
  const nodes: number[] = [];
  const joined: number[][] = [];
  const nodeIn = new Int32Array(N).fill(-1);
  const add = (x: number, z: number): number => {
    const i = joined.length;
    nodes.push(x, z);
    joined.push([]);
    nodeIn[cellAt(x, z)] = i;
    return i;
  };
  const join = (a: number, b: number): void => {
    if (a === b || joined[a].includes(b)) return;
    joined[a].push(b);
    joined[b].push(a);
  };
  const ring: number[] = [];
  if (sq) {
    for (let q = 0; q < 12; q++) ring.push(add(sq.x + Math.cos((q / 12) * Math.PI * 2) * sq.r * 0.62, sq.z + Math.sin((q / 12) * Math.PI * 2) * sq.r * 0.62));
    ring.forEach((a, q) => join(a, ring[(q + 1) % ring.length]));
    // (what stands in its middle is walked round)
    for (let k = 0; k < N; k++) if (nodeIn[k] < 0 && Math.hypot(xOf(k) - sq.x, zOf(k) - sq.z) < sq.r * 0.5) cost[k] = Infinity;
  } else ring.push(add(rootX, rootZ));

  const lanes: Lane[] = [];
  /** A lane from a place to the network there is. `onto`: right on to one of those cells, for a second way round. */
  const lay = (x: number, z: number, half: number, lead?: [number, number], onto?: Set<number>): number => {
    const from = cellAt(x, z);
    const { prev, hit } = spread([from], cost, (k) => (onto ? onto.has(nodeIn[k]) : nodeIn[k] >= 0));
    if (hit < 0) return -1;
    const cells: number[] = [];
    for (let k = hit; k >= 0; k = prev[k]) cells.push(k);
    const end = nodeIn[hit];
    // from the network outward: draw the steps of the grid out into an even line
    const px = cells.map(xOf);
    const pz = cells.map(zOf);
    px[0] = nodes[end * 2];
    pz[0] = nodes[end * 2 + 1];
    if (px.length < 2) {
      px.push(x);
      pz.push(z);
    }
    px[px.length - 1] = x;
    pz[pz.length - 1] = z;
    for (let it = 0; it < 14; it++) {
      for (let i = 1; i + 1 < px.length; i++) {
        const nx = (px[i - 1] + px[i] * 2 + px[i + 1]) / 4;
        const nz = (pz[i - 1] + pz[i] * 2 + pz[i + 1]) / 4;
        if (cost[cellAt(nx, nz)] === Infinity) continue;
        px[i] = nx;
        pz[i] = nz;
      }
    }
    const pts: number[] = [px[0], pz[0]];
    let was = end;
    for (let i = 1; i < px.length; i++) {
      const n = add(px[i], pz[i]);
      join(was, n);
      was = n;
      pts.push(px[i], pz[i]);
    }
    if (lead) pts.push(lead[0], lead[1]);
    lanes.push({ pts, half });
    return was;
  };
  const doors: number[] = all.map(() => -1);
  const toDoor = (h: House, half: number): void => {
    const [lx, lz] = doorOf(h);
    const [ax, az] = houseLocal(h, lx, lz + STEPS + (h.role === 'church' ? 0.2 : 1.1));
    doors[h.id] = lay(ax, az, half, houseLocal(h, lx, lz + (h.role === 'church' ? 0 : STEPS - 0.3)));
  };
  // the broad ways first: to the church, the road, the lift, the lodge
  toDoor(church, 2.4);
  if (road.length) {
    const roots = ring.map((n) => cellAt(nodes[n * 2], nodes[n * 2 + 1]));
    const { hit } = spread(roots, cost, (k) => toRoad[k] < 6.4 + CELL * 1.5);
    if (hit >= 0) {
      const hx = xOf(hit);
      const hz = zOf(hit);
      let lead: [number, number] | undefined;
      let bd = Infinity;
      for (let i = 0; i < road.length; i += 2) {
        const e = Math.hypot(road[i] - hx, road[i + 1] - hz);
        if (e < bd) {
          bd = e;
          lead = [hx + ((road[i] - hx) * (toRoad[hit] - 4)) / e, hz + ((road[i + 1] - hz) * (toRoad[hit] - 4)) / e];
        }
      }
      lay(hx, hz, 2.6, lead);
    }
  }
  if (inValley) {
    // to the edge of the open ground before the lift, on the side the village is
    const vx = rootX - lb.x - up.x * 20;
    const vz = rootZ - lb.z - up.z * 20;
    const l = Math.hypot(vx, vz) || 1;
    if (l > 60 && l < 420) lay(lb.x + up.x * 20 + (vx / l) * 48, lb.z + up.z * 20 + (vz / l) * 48, 2.4);
  }
  const rest = houses.filter((h) => h !== church).sort((a, b) => Math.hypot(a.x - rootX, a.z - rootZ) - Math.hypot(b.x - rootX, b.z - rootZ));
  for (const h of rest) toDoor(h, h.role === 'lodge' ? 2.1 : 1.5);

  const L: VillageLanes = { lanes, square: sq, nodes, joined, doors, ring };
  // and a few ways round, where neighbours would have to go back by the square to meet
  const lenOf = (way: number[]): number => way.reduce((s, n, i) => (i ? s + Math.hypot(nodes[n * 2] - nodes[way[i - 1] * 2], nodes[n * 2 + 1] - nodes[way[i - 1] * 2 + 1]) : 0), 0);
  for (let round = 0; round < 4; round++) {
    let best = 2.6;
    let pair: [number, number] | null = null;
    for (const a of rest) {
      for (const b of rest) {
        if (b.id <= a.id || doors[a.id] < 0 || doors[b.id] < 0) continue;
        const e = Math.hypot(nodes[doors[a.id] * 2] - nodes[doors[b.id] * 2], nodes[doors[a.id] * 2 + 1] - nodes[doors[b.id] * 2 + 1]);
        if (e > 60 || e < 14) continue;
        const way = wayAlong(L, doors[a.id], doors[b.id]);
        const far = way ? lenOf(way) / e : 0;
        if (far > best) {
          best = far;
          pair = [doors[a.id], doors[b.id]];
        }
      }
    }
    if (!pair) break;
    const [a, b] = pair;
    // (its two ends are doors; the way starts from the network there and must end at the other door's lane)
    const n = lay(nodes[a * 2], nodes[a * 2 + 1], 1.3, undefined, new Set([b, ...joined[b]]));
    if (n < 0) break;
    join(n, a);
  }
  return L;
}
