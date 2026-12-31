import { World } from '../gen/terrain';
import { SnowField } from './snow';
import { Weather } from './weather';
import type { Building, Lift, Resort, Run } from './resort';

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

/** The European danger scale, 1 to 5. */
export const SIZE_WORDS = ['', 'small', 'medium', 'large', 'very large'];
export const DANGER_WORDS = ['', 'low', 'moderate', 'considerable', 'high', 'very high'];
/** What one shot costs: the charge, and the flight or the climb to place it. */
export const SHOT_COST = 320;
/** How many paths the team of one avalanche post can shoot in a round, and how far from the post, m. */
export const BLAST_SHOTS = 5;
export const BLAST_REACH = 3200;
/** When the team goes out in the morning, and when a run buried by that round is clear again, hours of the day. */
export const BLAST_HOUR = 6.25;
export const CLEARED_HOUR = 10;
/**
 * A snowfall loads a slope in hours, not days: the team goes out again every so many hours after the
 * morning round, day and night, for what stands at the level set. Never below this level, though: under it
 * a slope does not let go by itself, and shooting it round the clock would be charges thrown away.
 */
export const BLAST_EVERY = 2;
export const BLAST_AGAIN = 3;
/** Which of the team's rounds falls between two hours of the clock: 0 the morning's, 1 and up the later ones, -1 none. */
export function blastRound(before: number, now: number): number {
  const rounds = Math.round(24 / BLAST_EVERY);
  const k = (h: number) => Math.floor((h - BLAST_HOUR + 24) / BLAST_EVERY) % rounds;
  return k(before) === k(now) ? -1 : k(now);
}
/** Clearing a buried piste, euros a metre; repairs, as a share of what the thing cost. */
export const CLEAR_COST_PER_M = 8;
export const TOWER_REPAIR = 0.04;
export const BUILDING_REPAIR = 0.15;
/** What someone caught in an avalanche costs the resort: the rescue, and what follows. */
export const CAUGHT_COST = 4_000;

const STEP = 16;
/**
 * Centimetres of unbonded snow on an ordinary start zone that make the danger "moderate to considerable" (index 1).
 * (Set by what a winter left alone lets go: about eighty slides on a mountain of sixty paths, thirty of them large.)
 */
const SLAB_SCALE = 30;
/** Tangent of the angle from the top of the start zone to where a slide of size 1..4 comes to rest. */
const ALPHA = [Infinity, 0.6, 0.5, 0.42, 0.36];
const NAME_HEADS = ['Rot', 'Schwarz', 'Weiß', 'Breit', 'Hoch', 'Wild', 'Stein', 'Gams', 'Schaf', 'Bären', 'Hirsch', 'Mittags', 'Abend', 'Wetter', 'Teufels', 'Kessel', 'Nord', 'Sonn', 'Eis', 'Donner', 'Kalt', 'Grau', 'Lang', 'Krumm'];
const NAME_TAILS = ['lahn', 'rinne', 'kar'];

/** A place avalanches start, and the way they take down the mountain. */
export interface AvPath {
  id: number;
  name: string;
  /** middle of the start zone */
  x: number;
  y: number;
  z: number;
  /** its top, m */
  top: number;
  /** hectares */
  area: number;
  /** mean rise over run of the start zone */
  steep: number;
  /** -1 stripped by the wind .. +1 loaded by it */
  drift: number;
  /** -1 faces south .. +1 north */
  north: number;
  /** the start zone: points of the snow grid */
  cells: number[];
  /** the fall line from the middle of the start zone, a point every 16 m: x, y, z */
  line: Float32Array;
  count: number;
  /** width of the track, m */
  width: number;
  /** how far down the line a slide of each size runs: index of its last point (0 for size 0) */
  reach: number[];
  // ── what the winter has made of it ──
  /** new and wind-packed snow not yet bonded to what lies under it, cm */
  slab: number;
  /** how wet the pack is from thaw and rain, 0..1.5 */
  wet: number;
  /** the smallest slide that reaches a run, a lift or a house; 5 where even the biggest reaches nothing */
  minSize: number;
  /** what lies in its way, with the smallest slide that gets there */
  runs: { run: Run; size: number }[];
  lifts: { lift: Lift; size: number }[];
  buildings: { building: Building; size: number }[];
}

/** A stretch of run under avalanche snow, or roped off because one may come. */
export interface AvClosure {
  run: number;
  /** samples along the run */
  from: number;
  to: number;
  /** the path it came down */
  path: number;
  /** clock time (seconds) at which the piste is clear again; 0 for a rope that stays while the danger does */
  until: number;
}

export interface AvSweep {
  runs: { run: Run; from: number; to: number }[];
  towers: { lift: Lift; tower: number }[];
  buildings: Building[];
}

export interface AvSave {
  slab: number[];
  wet: number[];
  closures: AvClosure[];
  repairs: { lift?: number; building?: number; until: number }[];
  threshold: number;
  shots: number;
  slides: number;
}

const hash = (a: number, b: number, c: number): number => {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * Avalanches. A mountain has its avalanche paths: open ground between 31° and 51° where a slab can
 * form, and below each the line a slide takes. Snowfall loads them, most of all on the lee side
 * when the wind blows; cold settles the load in a few days; thaw and rain soak the pack. From load
 * and wetness comes the danger, 1 to 5, and with it the chance that a path lets go by itself and
 * how big the slide is: a big one runs out far into the flat, a small one stops under the start
 * zone. What a slide sweeps is buried, broken or caught. A blasting team shoots loaded paths at
 * dawn, and again through a snowfall, while the slides are still small and nobody is under them.
 */
export class Avalanches {
  readonly paths: AvPath[] = [];
  closures: AvClosure[] = [];
  /** lifts and houses shut for repair: clock day on which they open again */
  repairs: { lift?: number; building?: number; until: number }[] = [];
  /** the team shoots paths from this danger level up: 2 moderate, 3 considerable, 4 high */
  threshold = 3;
  /** shots fired and slides come down this winter */
  shots = 0;
  slides = 0;
  /** runs, lifts or houses changed: look again at what lies under each path */
  stale = true;
  private readonly half: number;

  constructor(
    private world: World,
    private snow: SnowField,
    private forest: Float32Array | null,
    private seed = 1,
  ) {
    this.half = world.size / 2;
    this.find();
  }

  // ───────────────────────────── the paths of this mountain ─────────────────────────────

  private woods(x: number, z: number): number {
    if (!this.forest) return 0;
    const w = this.world;
    const i = clamp(Math.round((x + this.half) / w.cell), 0, w.grid - 1);
    const j = clamp(Math.round((z + this.half) / w.cell), 0, w.grid - 1);
    return this.forest[j * w.grid + i];
  }

  private find(): void {
    const { snow, world, half } = this;
    const n = snow.n;
    const cell = snow.cell;
    const low = world.village.y + 120;
    const rim = 5;
    // ground a slab can form on and slide off: steep, open, and high enough to carry a winter's snow
    const fit = new Uint8Array(n * n);
    const list: number[] = [];
    const score = new Float32Array(n * n);
    for (let j = rim; j < n - rim; j++) {
      for (let i = rim; i < n - rim; i++) {
        const k = j * n + i;
        const s = snow.slope[k];
        if (s < 0.6 || s > 1.25) continue;
        const x = i * cell - half;
        const z = j * cell - half;
        if (world.heightAt(x, z) < low || this.woods(x, z) > 0.3) continue;
        // not in or beside the village
        if (Math.hypot(x - world.village.x, z - world.village.z) < 320) continue;
        fit[k] = 1;
        // the likeliest ground first: about 38°, and loaded by the wind
        score[k] = (1 - Math.min(1, Math.abs(s - 0.8) / 0.45)) * (0.6 + 0.4 * Math.max(0, snow.drift[k])) + hash(this.seed, i, j) * 0.05;
        list.push(k);
      }
    }
    list.sort((a, b) => score[b] - score[a]);
    const taken = new Uint8Array(n * n);
    const R = 6; // 96 m: the start zone gathered round its best point
    const KEEP = 9; // 144 m: no second path starts this close
    const names = new Set<string>();
    for (const k0 of list) {
      if (this.paths.length >= 72) break;
      if (taken[k0]) continue;
      const i0 = k0 % n;
      const j0 = Math.floor(k0 / n);
      const cells: number[] = [];
      let sx = 0;
      let sz = 0;
      let steep = 0;
      let drift = 0;
      let north = 0;
      let top = -Infinity;
      for (let dj = -R; dj <= R; dj++) {
        for (let di = -R; di <= R; di++) {
          if (di * di + dj * dj > R * R) continue;
          const i = i0 + di;
          const j = j0 + dj;
          if (i < 0 || j < 0 || i >= n || j >= n) continue;
          const k = j * n + i;
          if (!fit[k] || taken[k]) continue;
          cells.push(k);
          const x = i * cell - half;
          const z = j * cell - half;
          sx += x;
          sz += z;
          steep += snow.slope[k];
          drift += snow.drift[k];
          north += snow.north[k];
          top = Math.max(top, world.heightAt(x, z));
        }
      }
      // (taken either way, so a scrap of steep ground is not tried again from each of its points)
      for (let dj = -KEEP; dj <= KEEP; dj++) {
        for (let di = -KEEP; di <= KEEP; di++) {
          if (di * di + dj * dj > KEEP * KEEP) continue;
          const i = i0 + di;
          const j = j0 + dj;
          if (i >= 0 && j >= 0 && i < n && j < n) taken[j * n + i] = 1;
        }
      }
      if (cells.length < 22) continue;
      const c = cells.length;
      const x = sx / c;
      const z = sz / c;
      const area = (c * cell * cell) / 10_000;
      const p: AvPath = {
        id: this.paths.length + 1,
        name: '',
        x,
        y: world.heightAt(x, z),
        z,
        top,
        area,
        steep: steep / c,
        drift: drift / c,
        north: north / c,
        cells,
        line: new Float32Array(0),
        count: 0,
        width: clamp(Math.sqrt(area * 10_000) * 0.9, 50, 150),
        reach: [0, 0, 0, 0, 0],
        slab: 0,
        wet: 0,
        minSize: 5,
        runs: [],
        lifts: [],
        buildings: [],
      };
      this.trace(p);
      // a path that goes nowhere (a ledge above a flat) is not one
      if (p.reach[2] < 6) continue;
      for (let t = 0; t < 80; t++) {
        const name = NAME_HEADS[Math.floor(hash(this.seed + t, p.id, 7) * NAME_HEADS.length)] + NAME_TAILS[Math.floor(hash(this.seed + t, p.id, 11) * NAME_TAILS.length)];
        if (names.has(name)) continue;
        names.add(name);
        p.name = name;
        break;
      }
      if (!p.name) p.name = `Lahn ${p.id}`;
      this.paths.push(p);
    }
  }

  /** The line a slide takes from a start zone, and how far slides of each size run along it. */
  private trace(p: AvPath): void {
    const w = this.world;
    const half = this.half - 40;
    const pts: number[] = [p.x, p.y, p.z];
    let x = p.x;
    let z = p.z;
    let dx = 0;
    let dz = 0;
    let lowest = p.y;
    const e = 24;
    for (let i = 1; i < 170; i++) {
      const gx = (w.heightAt(x + e, z) - w.heightAt(x - e, z)) / (2 * e);
      const gz = (w.heightAt(x, z + e) - w.heightAt(x, z - e)) / (2 * e);
      const g = Math.hypot(gx, gz);
      // moving snow keeps its heading over a bump or across a flat
      let nx = g > 1e-4 ? -gx / g : dx;
      let nz = g > 1e-4 ? -gz / g : dz;
      const keep = i === 1 ? 0 : g > 0.25 ? 0.45 : 0.8;
      nx = dx * keep + nx * (1 - keep);
      nz = dz * keep + nz * (1 - keep);
      const l = Math.hypot(nx, nz);
      if (l < 1e-4) break;
      dx = nx / l;
      dz = nz / l;
      x += dx * STEP;
      z += dz * STEP;
      if (Math.abs(x) > half || Math.abs(z) > half) break;
      const y = w.heightAt(x, z);
      // it does not climb out of the hollow it ran into
      if (y > lowest + 8) break;
      lowest = Math.min(lowest, y);
      pts.push(x, y, z);
    }
    const count = pts.length / 3;
    // where the slope from the top of the start zone down to the tongue of the slide gets too flat, it stops
    const back = Math.sqrt(p.area * 10_000) / 2;
    const reach = [0, 0, 0, 0, 0];
    for (let s = 1; s <= 4; s++) {
      let last = 0;
      let wooded = 0;
      for (let i = 1; i < count; i++) {
        const alpha = (p.top - pts[i * 3 + 1]) / (i * STEP + back);
        if (alpha < ALPHA[s]) break;
        // a small slide is caught by standing forest; a big one goes through it
        if (s <= 2 && i * STEP > back + 30) {
          wooded = this.woods(pts[i * 3], pts[i * 3 + 2]) > 0.5 ? wooded + 1 : 0;
          if (wooded >= 3) break;
        }
        last = i;
      }
      reach[s] = Math.max(last, reach[s - 1]);
    }
    p.reach = reach;
    p.count = Math.min(count, reach[4] + 1);
    p.line = Float32Array.from(pts.slice(0, p.count * 3));
  }

  /** Half the width of what a slide of this size sweeps, m. */
  halfWidth(p: AvPath, size: number): number {
    return (p.width / 2) * (0.6 + 0.15 * size);
  }

  /** How far a point lies from the stretch of a path that a slide of this size sweeps; Infinity if beyond its end. */
  private offLine(p: AvPath, size: number, x: number, z: number): number {
    const last = p.reach[size];
    let best = Infinity;
    for (let i = 0; i <= last; i++) {
      const d = (p.line[i * 3] - x) ** 2 + (p.line[i * 3 + 2] - z) ** 2;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  // ───────────────────────────── what lies in the way ─────────────────────────────

  /** What a slide of this size down a path would sweep, as the resort stands. */
  sweep(resort: Resort, p: AvPath, size: number): AvSweep {
    const out: AvSweep = { runs: [], towers: [], buildings: [] };
    if (size < 1) return out;
    const hw = this.halfWidth(p, size);
    const last = p.reach[size];
    // the box the swept ground lies in, to pass over everything else quickly
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let i = 0; i <= last; i++) {
      x0 = Math.min(x0, p.line[i * 3]);
      x1 = Math.max(x1, p.line[i * 3]);
      z0 = Math.min(z0, p.line[i * 3 + 2]);
      z1 = Math.max(z1, p.line[i * 3 + 2]);
    }
    const pad = hw + 30;
    for (const run of resort.runs) {
      // (a run's rectangle is kept in cells of the ground grid)
      const r = run.rect;
      const c = this.world.cell;
      if (r.i1 * c - this.half < x0 - pad || r.i0 * c - this.half > x1 + pad || r.j1 * c - this.half < z0 - pad || r.j0 * c - this.half > z1 + pad) continue;
      let from = -1;
      let to = -1;
      for (let i = 0; i < run.count; i++) {
        const x = run.line[i * 3];
        const z = run.line[i * 3 + 2];
        if (x < x0 - pad || x > x1 + pad || z < z0 - pad || z > z1 + pad) continue;
        if (this.offLine(p, size, x, z) > hw + run.width / 2) continue;
        if (from < 0) from = i;
        to = i;
      }
      if (from >= 0) out.runs.push({ run, from, to });
    }
    for (const lift of resort.lifts) {
      lift.towers.forEach((t, k) => {
        if (t.x < x0 - pad || t.x > x1 + pad || t.z < z0 - pad || t.z > z1 + pad) return;
        // a tower stands up to the edge of a slide; it is the middle that breaks it
        if (this.offLine(p, size, t.x, t.z) <= hw * 0.8) out.towers.push({ lift, tower: k });
      });
    }
    for (const b of resort.buildings) {
      if (b.x < x0 - pad || b.x > x1 + pad || b.z < z0 - pad || b.z > z1 + pad) continue;
      if (this.offLine(p, size, b.x, b.z) <= hw) out.buildings.push(b);
    }
    return out;
  }

  /** Look again at what lies under each path. */
  refresh(resort: Resort): void {
    this.stale = false;
    for (const p of this.paths) {
      p.runs = [];
      p.lifts = [];
      p.buildings = [];
      p.minSize = 5;
      for (let s = 4; s >= 1; s--) {
        const sw = this.sweep(resort, p, s);
        if (!sw.runs.length && !sw.towers.length && !sw.buildings.length) break;
        p.minSize = s;
        for (const r of sw.runs) {
          const had = p.runs.find((x) => x.run === r.run);
          if (had) had.size = s;
          else p.runs.push({ run: r.run, size: s });
        }
        for (const t of sw.towers) {
          const had = p.lifts.find((x) => x.lift === t.lift);
          if (had) had.size = s;
          else p.lifts.push({ lift: t.lift, size: s });
        }
        for (const b of sw.buildings) {
          const had = p.buildings.find((x) => x.building === b);
          if (had) had.size = s;
          else p.buildings.push({ building: b, size: s });
        }
      }
    }
    // a rope across a run that is gone, or a repair on a lift that is, means nothing now
    this.closures = this.closures.filter((c) => resort.runs.some((r) => r.id === c.run));
    this.repairs = this.repairs.filter((r) => (r.lift !== undefined ? resort.lifts.some((l) => l.id === r.lift) : resort.buildings.some((b) => b.id === r.building)));
  }

  /** Would a slide of this size down the path sweep the point? */
  reaches(p: AvPath, size: number, x: number, z: number): boolean {
    return size >= 1 && this.offLine(p, Math.min(4, size), x, z) <= this.halfWidth(p, Math.min(4, size));
  }

  /** Paths that could reach something of the resort's, the most dangerous first. */
  threatening(w: Weather): AvPath[] {
    return this.paths.filter((p) => p.minSize <= 4).sort((a, b) => this.index(w, b) - this.index(w, a));
  }

  /** The paths whose biggest slide would sweep a point, for someone planning to build there. */
  pathsAt(x: number, z: number, margin = 0): AvPath[] {
    return this.paths.filter((p) => this.offLine(p, 4, x, z) <= this.halfWidth(p, 4) + margin);
  }

  // ───────────────────────────── load and danger ─────────────────────────────

  /** How close a path is to letting go: under 0.5 low, 1.1 moderate, 1.9 considerable, 2.8 high, above that very high. */
  index(w: Weather, p: AvPath): number {
    const depth = this.snow.depthAt(w, p.x, p.z);
    if (depth < 12) return 0;
    const pack = Math.min(1, depth / 35);
    const steep = 0.85 + 0.35 * clamp((p.steep - 0.62) / 0.4, 0, 1);
    return ((p.slab / SLAB_SCALE) * steep + p.wet * 1.6) * pack;
  }

  level(w: Weather, p: AvPath): number {
    const d = this.index(w, p);
    return d < 0.5 ? 1 : d < 1.1 ? 2 : d < 1.9 ? 3 : d < 2.8 ? 4 : 5;
  }

  /** The size of slide a path would let go now: 0 for nothing worth the name .. 4. A blasted slide comes away smaller. */
  size(w: Weather, p: AvPath, blasted = false): number {
    const d = this.index(w, p);
    return clamp(Math.floor(d * 0.75 + Math.log2(Math.max(1, p.area)) * 0.5 + (blasted ? -0.45 : 0.35)), blasted ? 0 : 1, blasted ? 3 : 4);
  }

  /** The day's danger for the resort: the worst of the paths that threaten it, or of all of them if none does. */
  bulletin(w: Weather): { level: number; general: number; paths: AvPath[] } {
    let general = 1;
    for (const p of this.paths) general = Math.max(general, this.level(w, p));
    const paths = this.threatening(w);
    let level = 0;
    for (const p of paths) level = Math.max(level, this.level(w, p));
    return { level, general, paths };
  }

  /**
   * Let `hours` pass over the paths. Returns those that let go by themselves, with the size of
   * the slide; their load is already gone.
   */
  step(w: Weather, hours: number, day: number, hour: number): { path: AvPath; size: number }[] {
    const out: { path: AvPath; size: number }[] = [];
    const daylight = clamp(Math.sin(((hour - 7) / 10) * Math.PI), 0, 1);
    const slot = Math.floor(hour * 2);
    for (const p of this.paths) {
      const T = w.tempAt(p.y);
      const fall = w.snowfall(p.y) * hours;
      const lee = Math.max(0, p.drift);
      const blow = clamp((w.wind - 20) / 45, 0, 1);
      // snow lands on every slope; the wind piles up to half as much again, in a storm more than as much again, on the lee side
      p.slab += fall * (1 + lee * (0.4 + 1.0 * blow));
      // and a strong wind moves loose snow that fell days ago
      if (w.wind > 35 && lee > 0.1 && w.freshAt(p.y) > 3) p.slab += lee * (w.wind - 35) * 0.02 * hours;
      // it bonds to what lies under it: over several days in hard frost, in a day or two when it is mild
      p.slab *= Math.exp(-hours / (T < -6 ? 110 : T < -1 ? 72 : 40));
      const rain = w.precip > 0.02 && T >= 0.8 ? w.precip : 0;
      if (T > 0 || rain > 0) {
        const sun = (1 - w.cloud) * daylight * clamp(0.4 - p.north * 1.5, 0, 1);
        p.wet = Math.min(1.5, p.wet + (Math.max(0, T) * 0.012 * (1 + sun) + rain * 0.08) * hours);
      } else p.wet *= Math.exp(-hours / 10);
      const d = this.index(w, p);
      if (d < 1.3) continue;
      // the more loaded, the likelier it goes by itself; most of all while the load is still coming
      const hazard = 0.009 * (d - 1.3) ** 2 * (fall > 0.5 * hours || rain > 0.3 ? 2 : 1);
      if (hash(this.seed * 31 + p.id, day, slot) < 1 - Math.exp(-hazard * hours)) {
        out.push({ path: p, size: this.size(w, p) });
        this.released(p, true);
      }
    }
    return out;
  }

  /** A path has let go, or was shot: what was on it is gone (or, shot without result, has shown it holds). */
  released(p: AvPath, slid: boolean): void {
    p.slab *= slid ? 0.12 : 0.6;
    p.wet *= slid ? 0.3 : 0.8;
    if (slid) this.slides++;
  }

  /** A new winter, or a summer: nothing left of the old one. */
  reset(): void {
    for (const p of this.paths) {
      p.slab = 0;
      p.wet = 0;
    }
    this.closures = [];
    this.shots = 0;
    this.slides = 0;
  }

  // ───────────────────────────── closures ─────────────────────────────

  /** Is a stretch of run (samples i0..i1) under avalanche snow or roped off? */
  blocks(run: Run, i0: number, i1: number): boolean {
    for (const c of this.closures) if (c.run === run.id && c.from <= i1 && c.to >= i0) return true;
    return false;
  }

  /** What shuts a run, if anything does: for its card. */
  closureOn(run: Run): { buried: boolean; path: AvPath | null; until: number } | null {
    const c = this.closures.find((x) => x.run === run.id && x.until > 0) ?? this.closures.find((x) => x.run === run.id);
    if (!c) return null;
    return { buried: c.until > 0, path: this.paths.find((p) => p.id === c.path) ?? null, until: c.until };
  }

  /** A slide lies on a run until `until` (clock seconds). */
  bury(run: Run, from: number, to: number, path: AvPath, until: number): void {
    this.closures.push({ run: run.id, from, to, path: path.id, until });
  }

  /**
   * Bring the ropes up to date: cleared pistes open, and runs under a path at high danger or
   * worse are shut where a slide of the size it would let go now would cross them. Returns true if
   * anything changed.
   */
  rope(resort: Resort, w: Weather, now: number): boolean {
    if (this.stale) this.refresh(resort);
    const before = this.closures.map((c) => `${c.run}:${c.from}:${c.to}:${c.until > 0 ? 1 : 0}`).join('|');
    const kept = this.closures.filter((c) => c.until > now);
    for (const p of this.paths) {
      if (p.minSize > 4 || this.level(w, p) < 4) continue;
      const size = this.size(w, p);
      if (size < p.minSize) continue;
      for (const r of this.sweep(resort, p, size).runs) kept.push({ run: r.run.id, from: r.from, to: r.to, path: p.id, until: 0 });
    }
    this.closures = kept;
    return before !== kept.map((c) => `${c.run}:${c.from}:${c.to}:${c.until > 0 ? 1 : 0}`).join('|');
  }

  // ───────────────────────────── the map ─────────────────────────────

  /**
   * Draw the danger for the map view into the snow picture's third and fourth bytes: the level of
   * each path over the ground its biggest slide would sweep (third byte, level × 51), and where
   * that ground is (fourth byte: 255 in a start zone, 150 on the track, 0 elsewhere).
   */
  fill(w: Weather, out: Uint8Array): void {
    const n = this.snow.n;
    const cell = this.snow.cell;
    const half = this.half;
    for (let k = 0; k < n * n; k++) {
      out[k * 4 + 2] = 0;
      out[k * 4 + 3] = 0;
    }
    const mark = (i: number, j: number, lvl: number, mask: number) => {
      if (i < 0 || j < 0 || i >= n || j >= n) return;
      const k = (j * n + i) * 4;
      if (lvl > out[k + 2]) out[k + 2] = lvl;
      if (mask > out[k + 3]) out[k + 3] = mask;
    };
    for (const p of this.paths) {
      const lvl = this.level(w, p) * 51;
      const hw = this.halfWidth(p, 4);
      const r = Math.ceil(hw / cell) + 1;
      for (let s = 0; s < p.count; s++) {
        const ci = Math.round((p.line[s * 3] + half) / cell);
        const cj = Math.round((p.line[s * 3 + 2] + half) / cell);
        // the track narrows to a tongue at its far end
        const end = clamp((p.count - 1 - s) / 4, 0.35, 1);
        for (let dj = -r; dj <= r; dj++) {
          for (let di = -r; di <= r; di++) {
            const d = Math.hypot(di, dj) * cell;
            if (d > hw * end + cell) continue;
            // (the level is written a point further out than the mask, so the colour does not fade at the edge)
            mark(ci + di, cj + dj, lvl, d <= hw * end ? 150 : 0);
          }
        }
      }
      for (const k of p.cells) {
        const i = k % n;
        const j = Math.floor(k / n);
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) mark(i + di, j + dj, lvl, di === 0 && dj === 0 ? 255 : 0);
      }
    }
  }

  serialize(): AvSave {
    return {
      // (kept exact: a game loaded in mid-winter must go on as the one that was saved would have)
      slab: this.paths.map((p) => p.slab),
      wet: this.paths.map((p) => p.wet),
      closures: this.closures.map((c) => ({ ...c })),
      repairs: this.repairs.map((r) => ({ ...r })),
      threshold: this.threshold,
      shots: this.shots,
      slides: this.slides,
    };
  }

  restore(s: AvSave | undefined): void {
    if (!s) return;
    this.paths.forEach((p, i) => {
      p.slab = s.slab[i] ?? 0;
      p.wet = s.wet[i] ?? 0;
    });
    this.closures = (s.closures ?? []).map((c) => ({ ...c }));
    this.repairs = (s.repairs ?? []).map((r) => ({ ...r }));
    this.threshold = s.threshold ?? 3;
    this.shots = s.shots ?? 0;
    this.slides = s.slides ?? 0;
    this.stale = true;
  }
}
