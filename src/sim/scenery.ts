import { World } from '../gen/terrain';

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Directions looked in from each place, and how far out the ground is sampled along each, m. */
const DIRS = 16;
const REACH = [120, 300, 600, 1100, 1900, 3000];
/** A view scores from this figure up as "fine": what people ride up for, and pay for. */
export const VIEW_FINE = 0.45;

/** A view in a word. */
export function viewWord(v: number): string {
  return v >= 0.85 ? 'breathtaking' : v >= 0.68 ? 'grand' : v >= VIEW_FINE ? 'fine' : v >= 0.25 ? 'pleasant' : 'none to speak of';
}

/**
 * The views this mountain has, worked out from its shape: nothing is placed by hand. From each
 * place sixteen sight lines go out for three kilometres. A direction counts by how much country
 * lies open below it (a drop of a few hundred metres seen across a valley is a view; a slope
 * rising in front of the nose is not), a little by high peaks standing far off, and the place by
 * the best quarter of its horizon as much as by the whole round. A lake in sight adds to it.
 * Separately: how open the place is toward the setting sun. Standing forest shuts a view in,
 * so the figure asked for a place takes the trees around it into account.
 *
 * What stands on a good view does better for it: a terrace people ride up to, a piste liked for
 * what is seen from it, rooms that fetch more, a hut that fills at sunset.
 */
export class SceneryField {
  /** points per side: one every 32 m */
  readonly n: number;
  readonly cell = 32;
  /** 0..1, the view from open ground here */
  readonly open: Float32Array;
  /** 0..1, how open the place is to the west and how much lies below it that way */
  readonly west: Float32Array;
  /** the best view anywhere on the map, and where */
  readonly best: { x: number; z: number; v: number };

  constructor(
    private world: World,
    private forest: Float32Array | null,
  ) {
    this.n = Math.round(world.size / this.cell) + 1;
    this.open = new Float32Array(this.n * this.n);
    this.west = new Float32Array(this.n * this.n);
    this.best = { x: 0, z: 0, v: 0 };
    this.build();
  }

  private build(): void {
    const { n, cell, world } = this;
    const half = world.size / 2;
    const cos: number[] = [];
    const sin: number[] = [];
    for (let d = 0; d < DIRS; d++) {
      cos.push(Math.cos((d / DIRS) * Math.PI * 2));
      sin.push(Math.sin((d / DIRS) * Math.PI * 2));
    }
    const lake = world.lake;
    const score = new Float32Array(DIRS);
    // the country round about, coarsely (a point every 64 m, three kilometres beyond the map's edge):
    // what a sight line crosses hundreds of metres off need not be known to the metre
    const cg = 64;
    const ext = half + REACH[REACH.length - 1] + cg;
    const cn = Math.ceil((2 * ext) / cg) + 1;
    const coarse = new Float32Array(cn * cn);
    for (let j = 0; j < cn; j++) for (let i = 0; i < cn; i++) coarse[j * cn + i] = world.heightAt(i * cg - ext, j * cg - ext);
    const far = (x: number, z: number): number => {
      const fx = clamp((x + ext) / cg, 0, cn - 1.001);
      const fz = clamp((z + ext) / cg, 0, cn - 1.001);
      const i = Math.floor(fx);
      const j = Math.floor(fz);
      const tx = fx - i;
      const tz = fz - j;
      const a = coarse[j * cn + i] * (1 - tx) + coarse[j * cn + i + 1] * tx;
      const b = coarse[(j + 1) * cn + i] * (1 - tx) + coarse[(j + 1) * cn + i + 1] * tx;
      return a * (1 - tz) + b * tz;
    };
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = i * cell - half;
        const z = j * cell - half;
        const eye = world.heightAt(x, z) + 3;
        let sum = 0;
        let west = 0;
        let westN = 0;
        for (let d = 0; d < DIRS; d++) {
          // the sight line: what stands above the horizon so far hides what lies behind it
          let rise = -Infinity;
          let below = 0;
          let peaks = 0;
          for (const r of REACH) {
            const h = r < 200 ? world.heightAt(x + cos[d] * r, z + sin[d] * r) : far(x + cos[d] * r, z + sin[d] * r);
            const t = (h - eye) / r;
            if (t >= rise - 0.012) {
              if (eye - h > below) below = eye - h;
              // a wall of mountain far off, seen across the gap
              if (r >= 1900 && h - eye > 250) peaks = Math.max(peaks, smooth(250, 900, h - eye));
            }
            if (t > rise) rise = t;
          }
          // ground rising close in front shuts the direction; a deep drop opens it
          const shut = smooth(0.06, 0.4, rise);
          const s = Math.max(smooth(50, 520, below) * (1 - shut), 0.3 * peaks * (1 - smooth(0.25, 0.6, rise)));
          score[d] = s;
          sum += s;
          // west is -x: the sun goes down between south-west (winter) and north-west (summer)
          if (cos[d] < -0.7) {
            west += 0.55 * (1 - smooth(0.03, 0.2, rise)) + 0.45 * s;
            westN++;
          }
        }
        let quarter = 0;
        for (let d = 0; d < DIRS; d++) {
          let q = 0;
          for (let k = 0; k < DIRS / 4; k++) q += score[(d + k) % DIRS];
          quarter = Math.max(quarter, q / (DIRS / 4));
        }
        let v = 0.5 * quarter + 0.6 * (sum / DIRS);
        // the lake, if it can be seen from here
        if (lake && lake.rx > 0) {
          const dist = Math.hypot(lake.x - x, lake.z - z);
          if (dist > 60 && dist < 4000 && eye > lake.level + 25) {
            let seen = true;
            for (let s = 1; s < 8 && seen; s++) {
              const f = s / 8;
              if (far(x + (lake.x - x) * f, z + (lake.z - z) * f) > eye + (lake.level - eye) * f + 6) seen = false;
            }
            if (seen) v += 0.1;
          }
        }
        v = clamp(v, 0, 1);
        const k = j * n + i;
        this.open[k] = v;
        this.west[k] = clamp(west / Math.max(1, westN), 0, 1);
        if (v > this.best.v) {
          this.best.v = v;
          this.best.x = x;
          this.best.z = z;
        }
      }
    }
  }

  private sample(arr: Float32Array, x: number, z: number): number {
    const { n, cell } = this;
    const half = this.world.size / 2;
    const fx = clamp((x + half) / cell, 0, n - 1.001);
    const fz = clamp((z + half) / cell, 0, n - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const a = arr[j * n + i] * (1 - tx) + arr[j * n + i + 1] * tx;
    const b = arr[(j + 1) * n + i] * (1 - tx) + arr[(j + 1) * n + i + 1] * tx;
    return a * (1 - tz) + b * tz;
  }

  /** How much standing forest closes in a place, 0 open .. 1 deep in the trees: the trees within about 45 m. */
  private shutIn(x: number, z: number): number {
    if (!this.forest) return 0;
    const w = this.world;
    const half = w.size / 2;
    const gn = w.grid;
    let sum = 0;
    let c = 0;
    for (let a = 0; a < 6; a++) {
      const px = x + Math.cos(a * 1.047) * 45;
      const pz = z + Math.sin(a * 1.047) * 45;
      const k = clamp(Math.round((pz + half) / w.cell), 0, gn - 1) * gn + clamp(Math.round((px + half) / w.cell), 0, gn - 1);
      sum += w.cleared[k] ? 0 : this.forest[k];
      c++;
    }
    return sum / c;
  }

  /** The view from a place as it stands, 0..1: its open view, less what the trees around it hide. */
  viewAt(x: number, z: number): number {
    return this.sample(this.open, x, z) * (1 - 0.6 * this.shutIn(x, z));
  }

  /** The view a place would have with the trees around it down, 0..1. */
  open01(x: number, z: number): number {
    return this.sample(this.open, x, z);
  }

  /** How good a place this is to watch the sun go down from, 0..1. */
  sunsetAt(x: number, z: number): number {
    return this.sample(this.west, x, z) * (1 - 0.6 * this.shutIn(x, z));
  }

  /** The mean view along a line of x, y, z points (a run), from open ground: the piste itself is clear of trees. */
  along(line: Float32Array, count: number): number {
    let sum = 0;
    let c = 0;
    for (let i = 0; i < count; i += 3) {
      sum += this.sample(this.open, line[i * 3], line[i * 3 + 2]);
      c++;
    }
    return c ? sum / c : 0;
  }

  /** Draw the views for the map: per point of an `n` by `n` grid, the view and the sunset as bytes. */
  fill(out: Uint8Array, n: number): void {
    const size = this.world.size;
    const half = size / 2;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * size - half;
        const z = (j / (n - 1)) * size - half;
        const k = (j * n + i) * 4;
        const shut = 1 - 0.6 * this.shutIn(x, z);
        out[k] = Math.round(this.sample(this.open, x, z) * shut * 255);
        out[k + 1] = Math.round(this.sample(this.west, x, z) * shut * 255);
        out[k + 2] = 0;
        out[k + 3] = 0;
      }
    }
  }

  /** The view at a place in a few words: for the readout under the pointer. */
  describe(x: number, z: number): string {
    const v = this.viewAt(x, z);
    const s = this.sunsetAt(x, z);
    const trees = this.shutIn(x, z) > 0.35 && this.sample(this.open, x, z) >= VIEW_FINE ? ' (the trees hide much of it)' : '';
    return `view: ${viewWord(v)}${trees}${s >= 0.55 && v >= 0.3 ? ' · open to the sunset' : ''}`;
  }
}
