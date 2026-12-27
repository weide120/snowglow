import { World } from '../gen/terrain';
import { Weather } from './weather';
import { WindField } from './wind';

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Metres of altitude that facing north is worth to the snow on a slope (a face tilted 45° due
 * north counts as lying this much × 0.7 higher, one facing south as much lower). The picture of
 * the mountain uses the same figure, so the bare patches seen are the bare patches counted.
 */
export const ASPECT_LIFT = 170;
/** How much more snow a loaded lee slope holds than open ground, and how much less a scoured crest. */
export const DRIFT_SHARE = 0.22;

/**
 * How the snow lies on this mountain. The weather keeps one snowpack per 100 m of altitude; this
 * says what each place makes of it. Shaded faces keep snow as if they lay higher and sunny ones
 * lose it as if they lay lower; the prevailing wind strips crests and open shoulders and drops
 * what it carries on the lee side and in hollows; ground steeper than about 40° sheds much of
 * what falls on it. Runs are judged by this, the snow map draws it, and avalanche danger
 * starts from it.
 */
export class SnowField {
  /** points per side: one every 16 m */
  readonly n: number;
  readonly cell: number;
  /** the altitude each place counts as for its snow, m */
  readonly snowAlt: Float32Array;
  /** share of the snowpack at that altitude which lies here: about 0.3 on a cliff .. 1.22 in a loaded hollow */
  readonly share: Float32Array;
  /** -1 stripped by the wind .. +1 loaded by it */
  readonly drift: Float32Array;
  /** rise over run of the ground, over about 32 m */
  readonly slope: Float32Array;
  /** -1 faces south .. +1 faces north, scaled by how steep the face is */
  readonly north: Float32Array;

  constructor(
    private world: World,
    private wind: WindField,
    private forest: Float32Array | null,
  ) {
    this.cell = 16;
    this.n = Math.round(world.size / this.cell) + 1;
    const nn = this.n * this.n;
    this.snowAlt = new Float32Array(nn);
    this.share = new Float32Array(nn);
    this.drift = new Float32Array(nn);
    this.slope = new Float32Array(nn);
    this.north = new Float32Array(nn);
    this.rebuild();
  }

  /** Work it out again, after the ground or the forest changed. */
  rebuild(): void {
    const { n, cell, world, wind } = this;
    const half = world.size / 2;
    const low = world.village.y;
    const high = Math.max(low + 200, world.summit.y);
    const gn = world.grid;
    const reach = [50, 110, 200, 320];
    const e = 16;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const x = i * cell - half;
        const z = j * cell - half;
        const h = world.heightAt(x, z);
        const hx = (world.heightAt(Math.min(half, x + e), z) - world.heightAt(Math.max(-half, x - e), z)) / (2 * e);
        const hz = (world.heightAt(x, Math.min(half, z + e)) - world.heightAt(x, Math.max(-half, z - e))) / (2 * e);
        const grade = Math.hypot(hx, hz);
        // the ground rises toward the south (+z) on a face that looks north
        const north = hz / Math.sqrt(1 + grade * grade);
        this.slope[k] = grade;
        this.north[k] = north;
        this.snowAlt[k] = h + ASPECT_LIFT * north;
        // lee: the ground upwind stands above this place; crest or windward shoulder: it falls away
        let sx = -1;
        for (const d of reach) {
          const ux = clamp(x - wind.dirX * d, -half, half);
          const uz = clamp(z - wind.dirZ * d, -half, half);
          sx = Math.max(sx, (world.heightAt(ux, uz) - h) / d);
        }
        // the wind has little to move in the valley and a great deal on the tops
        const up = clamp((h - low) / (high - low), 0, 1);
        let drift = sx > 0.07 ? clamp((sx - 0.07) * 3.2, 0, 1) * (0.45 + 0.55 * up) : -clamp((0.07 - sx) * 3.4, 0, 1) * (0.15 + 0.85 * up);
        // standing forest keeps the snow where it fell
        if (this.forest) {
          const fk = clamp(Math.round((z + half) / world.cell), 0, gn - 1) * gn + clamp(Math.round((x + half) / world.cell), 0, gn - 1);
          if (!world.cleared[fk]) drift *= 1 - 0.75 * this.forest[fk];
        }
        this.drift[k] = drift;
      }
    }
    // the wind does not sort snow by the 16 m square: soften its part
    const soft = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        let s = 0;
        let c = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = i + di;
            const jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
            const w = di === 0 && dj === 0 ? 2 : 1;
            s += this.drift[jj * n + ii] * w;
            c += w;
          }
        }
        soft[j * n + i] = s / c;
      }
    }
    for (let k = 0; k < n * n; k++) {
      const hold = 1 - 0.68 * smooth(0.8, 1.45, this.slope[k]);
      this.drift[k] = soft[k];
      this.share[k] = (1 + DRIFT_SHARE * soft[k]) * hold;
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

  /** Snow lying at a place, cm. */
  depthAt(w: Weather, x: number, z: number): number {
    return w.depthAt(this.sample(this.snowAlt, x, z)) * this.sample(this.share, x, z);
  }

  /** Of that, what fell in the last day or so, cm. */
  freshAt(w: Weather, x: number, z: number): number {
    return w.freshAt(this.sample(this.snowAlt, x, z)) * this.sample(this.share, x, z);
  }

  /** -1 stripped by the wind .. +1 loaded by it, at a place. */
  driftAt(x: number, z: number): number {
    return this.sample(this.drift, x, z);
  }

  /** -1 faces south .. +1 faces north, at a place. */
  northAt(x: number, z: number): number {
    return this.sample(this.north, x, z);
  }

  /**
   * Draw the snow for the map view: four bytes a point. Depth as the square root of its share
   * of 3 m (so thin cover gets most of the scale), fresh snow as its share of 50 cm.
   */
  fill(w: Weather, out: Uint8Array): void {
    const nn = this.n * this.n;
    for (let k = 0; k < nn; k++) {
      const alt = this.snowAlt[k];
      const share = this.share[k];
      out[k * 4] = Math.round(Math.sqrt(Math.min(1, (w.depthAt(alt) * share) / 300)) * 255);
      out[k * 4 + 1] = Math.round(Math.min(1, (w.freshAt(alt) * share) / 50) * 255);
    }
  }

  /** What shapes the snow at a place, in a few words: for the readout under the pointer. */
  describe(x: number, z: number): string {
    const d = this.driftAt(x, z);
    const nth = this.northAt(x, z);
    const parts: string[] = [];
    if (nth > 0.12) parts.push('shaded face');
    else if (nth < -0.12) parts.push('sunny face');
    if (d > 0.3) parts.push('lee: the wind drops snow here');
    else if (d < -0.3) parts.push('wind-blown');
    if (this.sample(this.slope, x, z) > 0.95) parts.push('too steep to hold much');
    return parts.join(', ');
  }
}
