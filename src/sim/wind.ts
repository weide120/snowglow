import { mulberry32 } from '../core/rng';
import { World } from '../gen/terrain';
import { WINTER_DAYS } from './clock';

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** Days in the game's winter, for "about N days a winter" figures. */
export const SEASON_DAYS = WINTER_DAYS;

/**
 * How the wind lies on this mountain. One prevailing direction per mountain, and for every
 * place a factor that says how much of the general wind reaches it: crests and windward
 * shoulders get more, lee slopes, hollows and forest get less. Gusts over the season follow
 * a Weibull curve, so "how often is it over 60 km/h here" has a plain answer.
 */
export class WindField {
  /** points per side of the coarse grid */
  readonly n = 181;
  readonly cell: number;
  /** share of the general wind that reaches each grid point, about 0.3 .. 1.8 */
  readonly exposure: Float32Array;
  /** unit vector the prevailing wind blows toward */
  readonly dirX: number;
  readonly dirZ: number;
  /** where it blows from, in words */
  readonly from: string;
  /** Weibull scale (km/h) and shape of gust speeds on open mid-mountain ground */
  readonly scale: number;
  readonly shape: number;

  constructor(
    private world: World,
    private forest: Float32Array | null,
  ) {
    this.cell = world.size / (this.n - 1);
    this.exposure = new Float32Array(this.n * this.n);
    const rnd = mulberry32(world.seed * 131 + 7);
    // weather comes over the crest: mostly from the west and north-west (the valley runs east-west, the summit is north)
    // the direction it comes FROM, clockwise from north (north is -z): between west and north-north-west
    const ang = Math.PI * (1.5 + rnd() * 0.35);
    // the wind travels the opposite way
    this.dirX = -Math.sin(ang);
    this.dirZ = Math.cos(ang);
    this.from = COMPASS[Math.round(((ang / (Math.PI * 2)) * 8 + 8) % 8) % 8];
    this.scale = 25 + rnd() * 7;
    this.shape = 1.7;
    this.rebuild();
  }

  /** Work the exposure out again, after the ground or the forest changed. */
  rebuild(): void {
    const { n, cell, world } = this;
    const half = world.size / 2;
    const low = world.village.y;
    const high = Math.max(low + 200, world.summit.y);
    const raw = new Float32Array(n * n);
    const reach = [60, 130, 220, 340, 500];
    const gn = world.grid;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = i * cell - half;
        const z = j * cell - half;
        const h = world.heightAt(x, z);
        // higher is windier
        const fe = 0.5 + 0.95 * clamp((h - low) / (high - low), -0.1, 1.1);
        // shelter: how steeply the ground upwind rises above this point
        let sx = -1;
        for (const d of reach) {
          const hx = clamp(x - this.dirX * d, -half, half);
          const hz = clamp(z - this.dirZ * d, -half, half);
          sx = Math.max(sx, (world.heightAt(hx, hz) - h) / d);
        }
        // a lee slope is calmer but far from still; a windward shoulder or a crest gets the full force and more
        const fs = sx > 0.08 ? 1 - clamp((sx - 0.08) * 1.6, 0, 0.4) : 1 + clamp((0.08 - sx) * 1.5, 0, 0.42);
        // standing forest takes the edge off
        let ff = 1;
        if (this.forest) {
          const k = clamp(Math.round((z + half) / world.cell), 0, gn - 1) * gn + clamp(Math.round((x + half) / world.cell), 0, gn - 1);
          if (!world.cleared[k]) ff = 1 - 0.28 * this.forest[k];
        }
        raw[j * n + i] = fe * fs * ff;
      }
    }
    // soften: wind does not turn on a 30 m square
    const out = this.exposure;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        let s = 0;
        let c = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = i + di;
            const jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
            const wgt = di === 0 && dj === 0 ? 2 : 1;
            s += raw[jj * n + ii] * wgt;
            c += wgt;
          }
        }
        out[j * n + i] = clamp(s / c, 0.3, 1.8);
      }
    }
  }

  /** Share of the general wind at a place. */
  at(x: number, z: number): number {
    const { n, cell } = this;
    const half = this.world.size / 2;
    const fx = clamp((x + half) / cell, 0, n - 1.001);
    const fz = clamp((z + half) / cell, 0, n - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const e = this.exposure;
    const a = e[j * n + i] * (1 - tx) + e[j * n + i + 1] * tx;
    const b = e[(j + 1) * n + i] * (1 - tx) + e[(j + 1) * n + i + 1] * tx;
    return a * (1 - tz) + b * tz;
  }

  /** The most exposed stretch of a line through the given x,z points: a lift stops when its worst span does. */
  alongLine(pts: { x: number; z: number }[]): number {
    let peak = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s];
      const b = pts[s + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(len / 40));
      let prev = this.at(a.x, a.z);
      for (let k = 1; k <= steps; k++) {
        const f = k / steps;
        const e = this.at(a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f);
        // a single gusty spot does not stop a lift; 80 m of it does
        peak = Math.max(peak, (e + prev) / 2);
        prev = e;
      }
    }
    return peak || this.at(pts[0]?.x ?? 0, pts[0]?.z ?? 0);
  }

  /** Share of the season's hours with gusts above `limit` km/h at a place with this exposure. */
  shutShare(limit: number, exposure: number): number {
    const general = limit / Math.max(0.05, exposure);
    return Math.exp(-Math.pow(general / this.scale, this.shape));
  }

  /** The same as whole days of a season. */
  shutDays(limit: number, exposure: number): number {
    return this.shutShare(limit, exposure) * SEASON_DAYS;
  }

  /** General gust speed that is exceeded for this share of the time: 0.5 is a middling day. */
  quantile(share: number): number {
    return this.scale * Math.pow(-Math.log(clamp(share, 1e-6, 1)), 1 / this.shape);
  }
}
