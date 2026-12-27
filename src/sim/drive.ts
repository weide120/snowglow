import { World } from '../gen/terrain';

/**
 * The road in to a car park.
 *
 * A car park no longer has to stand beside the valley road: wherever the lot itself can be
 * levelled, a road is laid to it from the valley road (or from the village street where the
 * mountain has no road), and what it costs follows from how long it is and what ground it has
 * to cross. Across a level meadow that is little. Up a mountainside it is a great deal: a road
 * may climb no more than about one in nine, so it has to traverse and turn back on itself, and
 * every metre of it on a side slope is cut into the hill on one side and built up on the other.
 *
 * The route is searched on a 16 m grid, in sixteen directions, for the cheapest way: so the
 * price asked is the price of the best road that can be built, and a place no road can reach
 * says so.
 */

/** the grid the route is searched on: every second sample of the map */
const STEP = 2;
/** a road climbs this much without trouble, and no more than `GRADE_MOST` at all */
export const DRIVE_GRADE = 0.11;
const GRADE_MOST = 0.15;
/** and over either half of a step of the search, this */
const HALF_MOST = 0.19;
/** the ramp by which it comes onto the lot, over the few metres where the levelled ground meets the hill, may be this steep */
export const RAMP_MOST = 0.22;
/** ground steeper than this across the road is rock: nothing is cut into it */
const SIDE_MOST = 1.05;
/** € a metre on level open ground */
export const DRIVE_METRE = 60;
/** what a lot beside the road always had in its price: the first 150 m of level road */
export const DRIVE_FREE = 150 * DRIVE_METRE;
/** € for a turn back on itself: a hairpin is a platform built out from the hill */
const HAIRPIN = 9000;
/** € a metre more where the road meets a piste: it goes under it, in a covered cut, so that cars and skiers never meet */
const OVER_PISTE = 900;
/** the longest road anyone would build, m */
export const DRIVE_LONGEST = 3200;

const DIRS: [number, number][] = [
  [1, 0],
  [2, 1],
  [1, 1],
  [1, 2],
  [0, 1],
  [-1, 2],
  [-1, 1],
  [-2, 1],
  [-1, 0],
  [-2, -1],
  [-1, -1],
  [-1, -2],
  [0, -1],
  [1, -2],
  [1, -1],
  [2, -1],
];

export interface DrivePlan {
  /** the middle of the road as x,z pairs, from the valley road to the edge of the lot */
  line: number[];
  /** m */
  length: number;
  /** what the whole of it costs to build, € (the lot's own price has `DRIVE_FREE` of it in it already) */
  cost: number;
  /** m climbed from the road to the lot (negative: the lot lies below the road) */
  climb: number;
  /** turns back on itself */
  hairpins: number;
  /** m of it cut into a side slope of more than a quarter */
  cut: number;
  /** m of it through standing forest */
  forest: number;
  /** pistes it goes under */
  pistes: number;
}

export interface DriveGround {
  /** per map sample, 1 where nothing may be driven over: houses, stations, towers, the lake */
  blocked: Uint8Array;
  /** per map sample, the forest 0..1, or null */
  forest: Float32Array | null;
  /** where the road may start from: the valley road as x,z pairs; or, with no road, the village street */
  road: number[];
  street: { x: number; z: number; r: number } | null;
}

/** What the lot's price is with this road: the first 150 m of level road were always in it. */
export function driveCharge(d: DrivePlan | null): number {
  return d ? Math.max(0, Math.round((d.cost - DRIVE_FREE) / 500) * 500) : 0;
}

/** A road as it was saved: its line, and what follows from the line alone. */
export function driveFromLine(world: World, line: number[], x: number, z: number): DrivePlan {
  let length = 0;
  for (let q = 2; q + 1 < line.length; q += 2) length += Math.hypot(line[q] - line[q - 2], line[q + 1] - line[q - 1]);
  return { line, length, cost: 0, climb: world.heightAt(x, z) - world.heightAt(line[0], line[1]), hairpins: 0, cut: 0, forest: 0, pistes: 0 };
}

/** A binary heap of node ids ordered by a cost array. */
class Heap {
  private items: number[] = [];
  private keys: number[] = [];
  get size(): number {
    return this.items.length;
  }
  push(id: number, key: number): void {
    const a = this.items;
    const k = this.keys;
    let i = a.length;
    a.push(id);
    k.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      a[i] = a[p];
      k[i] = k[p];
      i = p;
    }
    a[i] = id;
    k[i] = key;
  }
  pop(): { id: number; key: number } {
    const a = this.items;
    const k = this.keys;
    const top = { id: a[0], key: k[0] };
    const id = a.pop()!;
    const key = k.pop()!;
    const n = a.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        a[i] = a[c];
        k[i] = k[c];
        i = c;
      }
      a[i] = id;
      k[i] = key;
    }
    return top;
  }
}

/**
 * The cheapest road from the valley road to a lot at x,z of radius `r`, or null where none can be
 * built (too steep all round, cut off by rock or water, or further than anyone would build).
 */
export function planDrive(world: World, ground: DriveGround, x: number, z: number, r: number): DrivePlan | null {
  const n = world.grid;
  const cell = world.cell;
  const half = world.size / 2;
  const N = Math.floor((n - 1) / STEP) + 1;
  const step = cell * STEP;
  const H = world.heights;
  const fine = (i: number, j: number) => j * STEP * n + i * STEP;
  // where it may start from: the samples the road runs through
  const goal = new Uint8Array(N * N);
  let goals = 0;
  let nearest = Infinity;
  const mark = (gx: number, gz: number, reach: number, joins = false) => {
    const hRoad = joins ? world.heightAt(gx, gz) : 0;
    const i0 = Math.max(0, Math.floor((gx - reach + half) / step));
    const i1 = Math.min(N - 1, Math.ceil((gx + reach + half) / step));
    const j0 = Math.max(0, Math.floor((gz - reach + half) / step));
    const j1 = Math.min(N - 1, Math.ceil((gz + reach + half) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const far = Math.hypot(i * step - half - gx, j * step - half - gz);
        if (far > reach) continue;
        // (the last few metres down onto the valley road are road too: a square that stands well above or below it is not on it)
        if (joins && Math.abs(H[fine(i, j)] - hRoad) > GRADE_MOST * Math.max(4, far)) continue;
        if (!goal[j * N + i]) goals++;
        goal[j * N + i] = 1;
      }
    }
  };
  if (ground.road.length >= 4) {
    for (let q = 0; q < ground.road.length; q += 2) {
      mark(ground.road[q], ground.road[q + 1], step * 0.75, true);
      nearest = Math.min(nearest, Math.hypot(ground.road[q] - x, ground.road[q + 1] - z));
    }
  } else if (ground.street) {
    mark(ground.street.x, ground.street.z, ground.street.r);
    nearest = Math.max(0, Math.hypot(ground.street.x - x, ground.street.z - z) - ground.street.r);
  }
  if (!goals || nearest > DRIVE_LONGEST) return null;
  // nothing is looked for further out than a road that long could go
  const reach = Math.min(DRIVE_LONGEST, Math.max(700, nearest * 2.2));
  const ci = Math.max(0, Math.min(N - 1, Math.round((x + half) / step)));
  const cj = Math.max(0, Math.min(N - 1, Math.round((z + half) / step)));
  const span = Math.ceil(reach / step);
  const i0 = Math.max(1, ci - span);
  const i1 = Math.min(N - 2, ci + span);
  const j0 = Math.max(1, cj - span);
  const j1 = Math.min(N - 2, cj + span);
  // (64 bits: the heap's keys are, and an entry is known to be stale by its key being more than what the square holds;
  // rounded to 32 bits, half of them would look stale and never be gone on from)
  const cost = new Float64Array(N * N).fill(Infinity);
  const from = new Int32Array(N * N).fill(-1);
  const dirOf = new Int8Array(N * N).fill(-1);
  const lenOf = new Float32Array(N * N);
  const done = new Uint8Array(N * N);
  const heap = new Heap();
  // the lot itself: wherever the road comes in, it is there
  const lot = Math.max(1, Math.round((r * 0.6) / step));
  for (let dj = -lot; dj <= lot; dj++) {
    for (let di = -lot; di <= lot; di++) {
      const i = ci + di;
      const j = cj + dj;
      if (i < 1 || j < 1 || i > N - 2 || j > N - 2 || Math.hypot(di, dj) * step > r * 0.6 + 1) continue;
      cost[j * N + i] = 0;
      heap.push(j * N + i, 0);
    }
  }
  const inLot = (i: number, j: number) => Math.hypot(i * step - half - x, j * step - half - z) <= r * 0.6 + 1;
  // the ground as it will be once the lot is levelled (or is already): flat on the lot at the height of its middle, and
  // blended back into the hill over the 11 m round it. So on a slope the road cannot come in from below or above, over
  // the wall or the cut: it comes in along the hill, level with the lot
  const level = world.heightAt(x, z);
  const flat = r + 1;
  const blend = r + 12;
  const close = Math.ceil(blend / step) + 1;
  const hOf = (i: number, j: number): number => {
    const h = H[fine(i, j)];
    if (Math.abs(i - ci) > close || Math.abs(j - cj) > close) return h;
    const d = Math.hypot(i * step - half - x, j * step - half - z);
    if (d >= blend) return h;
    if (d <= flat) return level;
    const t = (d - flat) / (blend - flat);
    return level + (h - level) * t * t * (3 - 2 * t);
  };
  // the same between the squares, for the last steps onto the lot: the levelled ground meets the hill within 11 m,
  // far less than a step of the search, so there the way is walked 4 m at a time
  const groundAt = (px: number, pz: number): number => {
    const h = world.heightAt(px, pz);
    const d = Math.hypot(px - x, pz - z);
    if (d >= blend) return h;
    if (d <= flat) return level;
    const t = (d - flat) / (blend - flat);
    return level + (h - level) * t * t * (3 - 2 * t);
  };
  const rampOk = (ai: number, aj: number, bi: number, bj: number, L: number): boolean => {
    const ax = ai * step - half;
    const az = aj * step - half;
    const bx = bi * step - half;
    const bz = bj * step - half;
    const parts = Math.max(2, Math.round(L / 4));
    let before = groundAt(ax, az);
    let twoBefore = before;
    for (let q = 1; q <= parts; q++) {
      const here = groundAt(ax + ((bx - ax) * q) / parts, az + ((bz - az) * q) / parts);
      // (over 8 m: two parts)
      if (q >= 2 && Math.abs(here - twoBefore) / ((2 * L) / parts) > RAMP_MOST) return false;
      twoBefore = before;
      before = here;
    }
    return true;
  };
  let end = -1;
  while (heap.size) {
    const top = heap.pop();
    const a = top.id;
    if (done[a] || top.key > cost[a]) continue;
    done[a] = 1;
    if (goal[a]) {
      end = a;
      break;
    }
    const ai = a % N;
    const aj = (a - ai) / N;
    const ha = hOf(ai, aj);
    const da = dirOf[a];
    for (let d = 0; d < 16; d++) {
      const bi = ai + DIRS[d][0];
      const bj = aj + DIRS[d][1];
      if (bi < i0 || bi > i1 || bj < j0 || bj > j1) continue;
      const b = bj * N + bi;
      if (done[b]) continue;
      const fb = fine(bi, bj);
      if (ground.blocked[fb] && !goal[b] && !inLot(bi, bj)) continue;
      const L = Math.hypot(DIRS[d][0], DIRS[d][1]) * step;
      if (lenOf[a] + L > DRIVE_LONGEST) continue;
      const hb = hOf(bi, bj);
      const g = Math.abs(hb - ha) / L;
      if (g > GRADE_MOST) continue;
      // and half-way along: a step from a level floor onto a steep bank can be gentle from end to end and far too steep in its second half
      const hm = H[fine(ai, aj) + (DIRS[d][1] * STEP * n + DIRS[d][0] * STEP) / 2];
      if (Math.max(Math.abs(hm - ha), Math.abs(hb - hm)) / (L / 2) > HALF_MOST) continue;
      if ((Math.abs(ai - ci) <= close + 2 && Math.abs(aj - cj) <= close + 2) && !rampOk(ai, aj, bi, bj, L)) continue;
      // how the ground falls across the road at the far end of this step
      const gx = (hOf(bi + 1, bj) - hOf(bi - 1, bj)) / (2 * step);
      const gz = (hOf(bi, bj + 1) - hOf(bi, bj - 1)) / (2 * step);
      const ux = (DIRS[d][0] * step) / L;
      const uz = (DIRS[d][1] * step) / L;
      const side = Math.abs(ux * gz - uz * gx);
      if (side > SIDE_MOST) continue;
      let c = DRIVE_METRE + 520 * Math.pow(side, 1.6) + 300 * g;
      if (g > DRIVE_GRADE) c += 2200 * (g - DRIVE_GRADE);
      if (ground.forest && ground.forest[fb] > 0.25 && !world.cleared[fb]) c += 22;
      if (world.pisteCover[fb] > 0.5) c += OVER_PISTE;
      let add = c * L;
      // a turn costs: a road swings round gently for nothing, and turns back on itself only on a built platform.
      // (No turn is ruled out: each square keeps only the cheapest way to it, so a turn forbidden there could cut off
      // a place that a slightly dearer way would have reached. The tightest is simply the dearest.)
      if (da >= 0) {
        let turn = Math.abs(d - da);
        if (turn > 8) turn = 16 - turn;
        if (turn >= 7) add += HAIRPIN * 2;
        else if (turn >= 5) add += HAIRPIN;
        else if (turn >= 3) add += 1200;
      }
      const nc = cost[a] + add;
      if (nc < cost[b]) {
        cost[b] = nc;
        from[b] = a;
        dirOf[b] = d;
        lenOf[b] = lenOf[a] + L;
        heap.push(b, nc);
      }
    }
  }
  if (end < 0) return null;
  // back from the road to the lot, as points
  const cells: number[] = [];
  for (let a = end; a >= 0; a = from[a]) cells.push(a);
  const raw: number[] = [];
  // (it joins the valley road at the road's own nearest point, not at the middle of a grid square)
  const ei = end % N;
  const ex = ei * step - half;
  const ez = ((end - ei) / N) * step - half;
  let jx = ex;
  let jz = ez;
  if (ground.road.length >= 4) {
    let best = Infinity;
    for (let q = 0; q < ground.road.length; q += 2) {
      const dd = Math.hypot(ground.road[q] - ex, ground.road[q + 1] - ez);
      if (dd < best) {
        best = dd;
        jx = ground.road[q];
        jz = ground.road[q + 1];
      }
    }
  }
  raw.push(jx, jz);
  /** which of the points are sharp turns: the road turns there on a platform, and the corner is not cut */
  const sharp: boolean[] = [false];
  let hairpins = 0;
  let cut = 0;
  let forest = 0;
  let pistes = 0;
  let onPiste = false;
  for (let q = 0; q < cells.length; q++) {
    const a = cells[q];
    const i = a % N;
    const j = (a - i) / N;
    const px = i * step - half;
    const pz = j * step - half;
    if (Math.hypot(px - jx, pz - jz) > step * 0.4 || q > 0) {
      raw.push(px, pz);
      // (walked from the road toward the lot: the way on from here was laid down when the next cell was reached from this side)
      let turn = q > 0 && q + 1 < cells.length && dirOf[a] >= 0 && dirOf[cells[q - 1]] >= 0 ? Math.abs(dirOf[a] - dirOf[cells[q - 1]]) : 0;
      if (turn > 8) turn = 16 - turn;
      sharp.push(turn >= 3);
    }
    if (q > 0) {
      const p = cells[q - 1];
      const L = Math.hypot(i - (p % N), j - Math.floor(p / N)) * step;
      const fb = fine(i, j);
      const gx = (H[fb + STEP] - H[fb - STEP]) / (2 * step);
      const gz = (H[fb + STEP * n] - H[fb - STEP * n]) / (2 * step);
      const ux = ((i - (p % N)) * step) / L;
      const uz = ((j - Math.floor(p / N)) * step) / L;
      if (Math.abs(ux * gz - uz * gx) > 0.25) cut += L;
      if (ground.forest && ground.forest[fb] > 0.25 && !world.cleared[fb]) forest += L;
      const piste = world.pisteCover[fb] > 0.5;
      if (piste && !onPiste) pistes++;
      onPiste = piste;
      if (q > 1) {
        let turn = Math.abs(dirOf[p] - dirOf[cells[q - 2]]);
        if (turn > 8) turn = 16 - turn;
        // (walked backwards, the direction kept at a cell is the one it was reached by from the lot's side)
        if (turn >= 5 && dirOf[cells[q - 2]] >= 0 && dirOf[p] >= 0) hairpins++;
      }
    }
    if (inLot(i, j)) break;
  }
  // the corners rounded off, twice, and then points every 6 m
  // (but not at a hairpin: cutting that corner would take the road straight up the slope between its two legs)
  let pts = raw;
  let keep = sharp;
  for (let pass = 0; pass < 2 && pts.length >= 6; pass++) {
    const next: number[] = [pts[0], pts[1]];
    const nextKeep: boolean[] = [false];
    const m = pts.length / 2;
    for (let i = 1; i + 1 < m; i++) {
      const x = pts[i * 2];
      const z = pts[i * 2 + 1];
      if (keep[i]) {
        next.push(x, z);
        nextKeep.push(true);
        continue;
      }
      next.push(x * 0.75 + pts[i * 2 - 2] * 0.25, z * 0.75 + pts[i * 2 - 1] * 0.25);
      next.push(x * 0.75 + pts[i * 2 + 2] * 0.25, z * 0.75 + pts[i * 2 + 3] * 0.25);
      nextKeep.push(false, false);
    }
    next.push(pts[pts.length - 2], pts[pts.length - 1]);
    nextKeep.push(false);
    pts = next;
    keep = nextKeep;
  }
  const line: number[] = [pts[0], pts[1]];
  let length = 0;
  let carry = 0;
  for (let q = 2; q < pts.length; q += 2) {
    const ax = pts[q - 2];
    const az = pts[q - 1];
    const L = Math.hypot(pts[q] - ax, pts[q + 1] - az);
    if (L < 1e-6) continue;
    let at = 6 - carry;
    while (at <= L) {
      line.push(ax + ((pts[q] - ax) * at) / L, az + ((pts[q + 1] - az) * at) / L);
      at += 6;
    }
    carry = L - (at - 6);
    length += L;
  }
  if (carry > 1.5) line.push(pts[pts.length - 2], pts[pts.length - 1]);
  const total = cost[end];
  return {
    line,
    length,
    cost: Math.round(total / 500) * 500,
    climb: world.heightAt(x, z) - world.heightAt(jx, jz),
    hairpins,
    cut,
    forest,
    pistes,
  };
}

/** A road's story in a line, for the card of the lot it leads to. */
export function driveWords(d: DrivePlan): string {
  const m = Math.round(d.length / 10) * 10;
  const parts: string[] = [];
  if (Math.abs(d.climb) >= 15) parts.push(`${d.climb > 0 ? 'climbing' : 'dropping'} ${Math.round(Math.abs(d.climb))} m`);
  if (d.hairpins) parts.push(d.hairpins === 1 ? 'one hairpin' : `${d.hairpins} hairpins`);
  if (d.cut >= 40) parts.push(`${Math.round(d.cut / 10) * 10} m cut into the hillside`);
  if (d.forest >= 40) parts.push(`${Math.round(d.forest / 10) * 10} m through forest`);
  if (d.pistes) parts.push(d.pistes === 1 ? 'an underpass beneath a piste' : `${d.pistes} underpasses beneath pistes`);
  return `${m} m of road${parts.length ? `, ${parts.join(', ')}` : ' over easy ground'}`;
}
