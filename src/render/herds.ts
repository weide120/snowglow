import { mulberry32 } from '../core/rng';
import { ROCK_STRIDE, Scatter, TREE_STRIDE } from '../gen/scatter';
import type { World } from '../gen/terrain';

/**
 * What the animals do, without the picture. Each grazes a while, walks a few steps, looks up, lies
 * down for longer. Chamois keep together, watch whoever comes near and run from them, uphill if
 * they can; when it has been quiet for a while they come back.
 */
export type Mode = 'graze' | 'walk' | 'look' | 'lie' | 'run';

export interface Beast {
  x: number;
  z: number;
  yaw: number;
  v: number;
  mode: Mode;
  /** seconds until it thinks again */
  left: number;
  tx: number;
  tz: number;
  /** its own place in the herd, from the middle */
  ox: number;
  oz: number;
  /** how far through its stride, in metres walked; and since the last print in the snow */
  gone: number;
  print: number;
  /** eased, for the picture: head down 0..1, lying 0..1, running 0..1 */
  head: number;
  lie: number;
  run: number;
  /** 0..1, its own */
  own: number;
}

export interface Herd {
  x: number;
  z: number;
  /** where it belongs */
  bx: number;
  bz: number;
  /** seconds since anybody came near */
  calm: number;
  /** seconds until it looks round for people again */
  look: number;
  spread: number;
  beasts: Beast[];
}

export interface Someone {
  x: number;
  z: number;
  /** m/s */
  speed: number;
}

interface Kind {
  walk: number;
  run: number;
  /** people nearer than this are run from (0: it does not mind them) */
  shy: number;
  graze: number;
  /** metres apart */
  room: number;
}
export const CHAMOIS: Kind = { walk: 1.1, run: 9, shy: 46, graze: 7, room: 3.4 };
export const COW: Kind = { walk: 0.8, run: 3, shy: 0, graze: 15, room: 4.6 };

const turnTo = (a: number, b: number): number => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** The single trees and rocks an animal goes round: `clear` says how far the nearest is beyond the room it needs, and which way is away from it. */
const known = new WeakMap<Scatter, ReturnType<typeof findObstacles>>();
export function obstacles(scatter: Scatter): ReturnType<typeof findObstacles> {
  let o = known.get(scatter);
  if (!o) known.set(scatter, (o = findObstacles(scatter)));
  return o;
}
function findObstacles(scatter: Scatter) {
  const CELL = 10;
  const cells = new Map<number, number[]>();
  const key = (i: number, j: number): number => (i + 2048) * 4096 + j + 2048;
  const put = (list: Float32Array, count: number, stride: number, r0: number, r1: number): void => {
    for (let i = 0; i < count; i++) {
      const x = list[i * stride];
      const z = list[i * stride + 2];
      const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
      const at = cells.get(k);
      const r = r0 + r1 * list[i * stride + 3];
      if (at) at.push(x, z, r);
      else cells.set(k, [x, z, r]);
    }
  };
  put(scatter.trees, scatter.treeCount, TREE_STRIDE, 0.8, 1.2);
  put(scatter.rocks, scatter.rockCount, ROCK_STRIDE, 0.8, 0.9);
  const out = { gap: 1e9, x: 0, z: 0 };
  return (x: number, z: number): typeof out => {
    out.gap = 1e9;
    const ci = Math.floor(x / CELL);
    const cj = Math.floor(z / CELL);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const at = cells.get(key(i, j));
      if (at) for (let q = 0; q < at.length; q += 3) {
        const d = Math.hypot(x - at[q], z - at[q + 1]);
        if (d - at[q + 2] < out.gap) {
          out.gap = d - at[q + 2];
          out.x = (x - at[q]) / (d || 1);
          out.z = (z - at[q + 1]) / (d || 1);
        }
      }
    }
    return out;
  };
}

/** Ground an animal may stand on: no wood, no piste, not steep, nothing built. */
export function openGround(world: World, scatter: Scatter, taken: (x: number, z: number) => boolean, steep: number, onRuns = false) {
  const half = world.size / 2;
  const clear = obstacles(scatter);
  const free = (x: number, z: number): boolean => {
    if (Math.abs(x) > half - 150 || Math.abs(z) > half - 150) return false;
    const k = Math.round((z + half) / world.cell) * world.grid + Math.round((x + half) / world.cell);
    if (scatter.forestDensity[k] > 0.15 || (!onRuns && world.pisteCover[k] > 0)) return false;
    return world.slopeAt(x, z) < steep && clear(x, z).gap > 0 && !taken(x, z);
  };
  return { free, clear };
}

export function makeHerd(x: number, z: number, n: number, spread: number, kind: Kind, free: (x: number, z: number) => boolean, rnd: () => number): Herd {
  const h: Herd = { x, z, bx: x, bz: z, calm: 999, look: rnd(), spread, beasts: [] };
  for (let i = 0; i < n; i++) {
    let ox = 0;
    let oz = 0;
    for (let t = 0; t < 30; t++) {
      const a = rnd() * Math.PI * 2;
      const d = Math.sqrt(rnd()) * spread;
      ox = Math.cos(a) * d;
      oz = Math.sin(a) * d;
      if (free(x + ox, z + oz) && h.beasts.every((b) => Math.hypot(b.x - x - ox, b.z - z - oz) > kind.room * 1.3)) break;
    }
    const lies = rnd() < 0.2;
    h.beasts.push({ x: x + ox, z: z + oz, yaw: rnd() * 6.28, v: 0, mode: lies ? 'lie' : 'graze', left: rnd() * kind.graze * (lies ? 5 : 1), tx: x + ox, tz: z + oz, ox, oz, gone: rnd() * 5, print: 0, head: lies ? 0 : 1, lie: lies ? 1 : 0, run: 0, own: rnd() });
  }
  return h;
}

export function createHerds(world: World, kind: Kind, ground: ReturnType<typeof openGround>, seed: number) {
  const { free, clear } = ground;
  const rnd = mulberry32(seed);
  let herds: Herd[] = [];

  /** Away from whoever comes: the best of the ways it could run. */
  const flee = (h: Herd, p: Someone): void => {
    const away = Math.atan2(h.x - p.x, h.z - p.z);
    const y = world.heightAt(h.x, h.z);
    let best = -1e9;
    let to: [number, number] | null = null;
    for (let i = -4; i <= 4; i++) for (const far of [130, 80]) {
      const a = away + i * 0.38;
      const x = h.x + Math.sin(a) * far;
      const z = h.z + Math.cos(a) * far;
      if (!free(x, z)) continue;
      let open = 0;
      for (let t = 0.2; t < 1; t += 0.2) if (free(h.x + (x - h.x) * t, h.z + (z - h.z) * t)) open++;
      const score = open * 22 + far * 0.3 - Math.abs(i) * 7 + Math.max(-40, Math.min(40, world.heightAt(x, z) - y)) * 0.7;
      if (score > best) {
        best = score;
        to = [x, z];
      }
    }
    // (nowhere open to go: straight away from them all the same)
    if (to) [h.x, h.z] = to;
    else {
      h.x += Math.sin(away) * 40;
      h.z += Math.cos(away) * 40;
    }
    for (const b of h.beasts) {
      b.mode = 'run';
      b.left = 14 + rnd() * 4;
      aim(h, b, 0.75);
    }
  };

  const aim = (h: Herd, b: Beast, k: number): void => {
    b.tx = h.x + b.ox * k;
    b.tz = h.z + b.oz * k;
  };

  const think = (h: Herd, b: Beast, hour: number): void => {
    const night = hour < 6 || hour > 20;
    const far = Math.hypot(b.x - h.x - b.ox, b.z - h.z - b.oz);
    const r = rnd();
    if (b.mode === 'graze' || b.mode === 'look' || b.mode === 'run') {
      if (far > 9 || r < 0.6) {
        b.mode = 'walk';
        b.left = 14;
        // a few steps on, or after the others
        for (let t = 0; t < 6; t++) {
          const a = b.yaw + (rnd() - 0.5) * 2.6;
          const d = kind.room * (0.8 + rnd() * 1.6);
          b.tx = far > 9 ? h.x + b.ox : b.x + Math.sin(a) * d;
          b.tz = far > 9 ? h.z + b.oz : b.z + Math.cos(a) * d;
          if (far > 9) b.left = 60;
          if (far > 9 || free(b.tx, b.tz)) break;
          b.tx = b.x;
          b.tz = b.z;
        }
      } else if (r < (night ? 0.95 : 0.7) && h.calm > 60) {
        b.mode = 'lie';
        b.left = kind.graze * (4 + rnd() * 8);
      } else {
        b.mode = b.mode === 'look' ? 'graze' : 'look';
        b.left = b.mode === 'look' ? 2 + rnd() * 4 : kind.graze * (0.6 + rnd());
      }
    } else {
      b.mode = 'graze';
      b.left = kind.graze * (0.5 + rnd());
    }
  };

  const step = (dt: number, hour: number, people: Someone[]): void => {
    for (const h of herds) {
      h.calm += dt;
      h.look -= dt;
      if (kind.shy && h.look <= 0) {
        h.look = 0.3 + rnd() * 0.2;
        let near: Someone | null = null;
        let nd = 1e9;
        for (const p of people) {
          if (Math.abs(p.x - h.x) > 190 || Math.abs(p.z - h.z) > 190) continue;
          for (const b of h.beasts) {
            // (somebody who comes at speed frightens from further off)
            const d = Math.hypot(p.x - b.x, p.z - b.z) - (p.speed > 3 ? 14 : 0);
            if (d < nd) {
              nd = d;
              near = p;
            }
          }
        }
        if (near && nd < kind.shy) {
          if (h.beasts.every((b) => b.mode !== 'run' || Math.hypot(b.tx - b.x, b.tz - b.z) < 25)) flee(h, near);
          h.calm = 0;
        } else if (near && nd < kind.shy * 1.9) {
          h.calm = Math.min(h.calm, 20);
          for (const b of h.beasts) if (b.mode === 'graze' || b.mode === 'lie' || b.mode === 'walk') {
            // heads up, towards them
            b.mode = 'look';
            b.left = 3 + rnd() * 3;
            b.tx = near.x;
            b.tz = near.z;
          }
        }
        // home again, a piece at a time, once it has been quiet
        const d = Math.hypot(h.bx - h.x, h.bz - h.z);
        if (h.calm > 90 && d > 5) {
          const k = Math.min(1, 45 / d);
          const x = h.x + (h.bx - h.x) * k;
          const z = h.z + (h.bz - h.z) * k;
          if (free(h.bx, h.bz)) {
            h.x = x;
            h.z = z;
          } else {
            // (something has been built there: this is where they live now)
            h.bx = h.x;
            h.bz = h.z;
          }
          h.calm = 50;
        }
      }
      for (const b of h.beasts) {
        b.left -= dt;
        if (b.left <= 0) think(h, b, hour);
        let want = 0;
        const dx = b.tx - b.x;
        const dz = b.tz - b.z;
        const d = Math.hypot(dx, dz);
        if (b.mode === 'walk' || b.mode === 'run') {
          if (d < 0.9) {
            b.mode = b.mode === 'run' ? 'look' : 'graze';
            b.left = b.mode === 'look' ? 4 + rnd() * 5 : kind.graze * (0.6 + rnd());
          } else want = b.mode === 'run' ? Math.min(kind.run * (0.88 + b.own * 0.2), 1.5 + d * 0.8) : kind.walk * (0.8 + b.own * 0.4);
        }
        // (nobody gets up and goes in one moment)
        if (b.lie > 0.15) want = 0;
        const moves = b.mode === 'walk' || b.mode === 'run' || (b.mode === 'look' && d > 1.2 && d < 200);
        if (moves && b.lie < 0.3) {
          const off = turnTo(b.yaw, Math.atan2(dx, dz));
          const rate = b.mode === 'run' ? 4.5 : 1.1;
          const swing = Math.max(-rate * dt, Math.min(rate * dt, off));
          // turning on the spot takes steps as well
          if (b.mode !== 'look' || Math.abs(off) > 0.5) {
            b.yaw += swing;
            if (want === 0) b.gone += Math.abs(swing) * 0.7;
          }
          want *= Math.max(0.12, Math.cos(Math.min(1.5, Math.abs(off))));
        }
        // room for each other
        for (const o of h.beasts) {
          if (o === b) continue;
          const ex = b.x - o.x;
          const ez = b.z - o.z;
          const e = Math.hypot(ex, ez);
          if (e > kind.room || e < 1e-3) continue;
          if (b.v > 0.05 || e < kind.room * 0.6) {
            const push = Math.min(1, (kind.room - e) * 0.8) * dt * (b.mode === 'run' ? 2.5 : 0.5);
            b.x += (ex / e) * push;
            b.z += (ez / e) * push;
            b.gone += push;
          }
          // (whoever stands in the way is waited for)
          if (b.mode === 'walk' && (ex * Math.sin(b.yaw) + ez * Math.cos(b.yaw)) / e < -0.8) {
            want = 0;
            b.left = Math.min(b.left, 1.5);
          }
        }
        // round a tree, not through it: turned along its edge, and kept off
        if (b.v > 0.3) {
          const t = clear(b.x + Math.sin(b.yaw) * Math.min(5, b.v), b.z + Math.cos(b.yaw) * Math.min(5, b.v));
          if (t.gap < 0.6) {
            const cross = Math.sin(b.yaw) * t.z - Math.cos(b.yaw) * t.x;
            b.yaw += (cross > 0 ? -1 : 1) * (b.mode === 'run' ? 6.5 : 1.5) * dt;
          }
          const c = clear(b.x, b.z);
          if (c.gap < 0) {
            const push = Math.min(-c.gap, (1 + b.v) * dt);
            b.x += c.x * push;
            b.z += c.z * push;
          }
        }
        b.v += Math.max(-9 * dt, Math.min((b.mode === 'run' ? 9 : 1.2) * dt, want - b.v));
        const nx = b.x + Math.sin(b.yaw) * b.v * dt;
        const nz = b.z + Math.cos(b.yaw) * b.v * dt;
        if (b.v > 0.01 && b.mode === 'walk' && !free(nx, nz) && free(b.x, b.z)) {
          b.v = 0;
          b.mode = 'graze';
          b.left = 2 + rnd() * 3;
        } else {
          b.x = nx;
          b.z = nz;
        }
        b.gone += b.v * dt;
        b.print += b.v * dt;
        const ease = (from: number, to: number, r: number): number => from + Math.max(-r * dt, Math.min(r * dt, to - from));
        b.head = ease(b.head, b.mode === 'graze' ? 1 : b.mode === 'walk' ? 0.3 : 0, b.mode === 'graze' ? 0.6 : 1.8);
        b.lie = ease(b.lie, b.mode === 'lie' ? 1 : 0, b.mode === 'run' ? 2 : 0.5);
        b.run = ease(b.run, b.v > kind.walk * 2.2 ? 1 : 0, 3);
      }
    }
  };
  return {
    get herds() {
      return herds;
    },
    set(list: Herd[]): void {
      herds = list;
    },
    step,
  };
}
