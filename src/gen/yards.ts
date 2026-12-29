import { mulberry32 } from '../core/rng';
import { HOUSE_SCALE, House, houseLocal } from './houses';
import { VillageLanes, blocksOf, doorOf, fromLine, fromWalls } from './lanes';
import type { World } from './terrain';

/**
 * What stands about the village's houses: lamps along the lanes, a fountain and benches on the
 * square, fences round the gardens, a few trees in them, snow shovelled aside at the doors.
 * Only where each stands is settled here, once for a mountain; what the resort builds over goes
 * from the picture (see render/villageYard.ts).
 */
export interface Yards {
  /** x, z and the way its arm looks */
  lamps: { x: number; z: number; rot: number }[];
  /** lengths of fence from a to b; `kind` 0 pickets, 1 rails, 2 a dry-stone wall */
  fences: { ax: number; az: number; bx: number; bz: number; kind: number }[];
  /** x, z, how far across and how high */
  heaps: { x: number; z: number; r: number; h: number }[];
  benches: { x: number; z: number; rot: number }[];
  /** x, z, size (1 a tree of the forest), and which of the forest's shapes */
  trees: { x: number; z: number; size: number; shape: number }[];
}

export function layoutYards(world: World, all: House[], L: VillageLanes): Yards {
  const rnd = mulberry32(world.seed * 89 + 31);
  const out: Yards = { lamps: [], fences: [], heaps: [], benches: [], trees: [] };
  const houses = all.filter((h) => h.place !== 'lone');
  const blocks = new Map(houses.map((h) => [h, blocksOf(h)]));
  const doorAt = houses.map((h) => {
    const [x, z] = doorOf(h);
    return houseLocal(h, x, z);
  });
  const sq = L.square;
  /** clear ground from here to the nearest wall, and to the edge of the nearest lane, m */
  const wall = (x: number, z: number, but?: House): number => {
    let d = Infinity;
    for (const h of houses) if (h !== but && Math.hypot(h.x - x, h.z - z) < h.r + 20) d = Math.min(d, fromWalls(h, x, z, blocks.get(h)));
    return d;
  };
  const lane = (x: number, z: number): number => {
    let d = sq ? Math.hypot(x - sq.x, z - sq.z) - sq.r : Infinity;
    for (const l of L.lanes) d = Math.min(d, fromLine(l.pts, x, z) - l.half);
    return d;
  };
  const near: number[] = [];
  for (let i = 0; i + 1 < world.road.length; i += 2) if (Math.hypot(world.road[i] - houses[0].x, world.road[i + 1] - houses[0].z) < 420) near.push(world.road[i], world.road[i + 1]);
  const lb = world.starter.liftBase;
  const up = world.uphill;
  /** ground that is not kept for the road, the first lift or the first runs, nor under water */
  const free = (x: number, z: number): boolean => {
    if (near.length && fromLine(near, x, z) < 11) return false;
    if (!world.hamlet && Math.hypot(x - lb.x - up.x * 20, z - lb.z - up.z * 20) < 46) return false;
    if (world.slopeAt(x, z) > 0.3) return false;
    if (Math.hypot(x - world.lake.x, z - world.lake.z) < Math.max(world.lake.rx, world.lake.rz) * 1.5 && world.heightAt(x, z) < world.lake.level + 1.4) return false;
    for (const run of world.starter.runs) if (fromLine(run.points, x, z) < run.width / 2 + 3) return false;
    return true;
  };

  // lamps: four round the square, then along the lanes, first one side and then the other
  const lamp = (x: number, z: number, tx: number, tz: number): boolean => {
    if (wall(x, z) < 1.3 || lane(x, z) < 0.35 || !free(x, z)) return false;
    if (out.lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 19)) return false;
    if (doorAt.some(([dx, dz]) => Math.hypot(dx - x, dz - z) < 7)) return false;
    out.lamps.push({ x, z, rot: Math.atan2(tx - x, tz - z) });
    return true;
  };
  if (sq) for (let q = 0; q < 8 && out.lamps.length < 4; q++) lamp(sq.x + Math.cos(0.6 + (q * Math.PI) / 4) * (sq.r + 0.9), sq.z + Math.sin(0.6 + (q * Math.PI) / 4) * (sq.r + 0.9), sq.x, sq.z);
  for (const l of L.lanes) {
    let run = 13;
    let side = rnd() < 0.5 ? 1 : -1;
    for (let i = 2; i + 1 < l.pts.length; i += 2) {
      const dx = l.pts[i] - l.pts[i - 2];
      const dz = l.pts[i + 1] - l.pts[i - 1];
      const e = Math.hypot(dx, dz);
      run += e;
      if (run < 25 || e < 0.1) continue;
      for (const s of [side, -side]) {
        const o = (l.half + 0.8) * s;
        if (!lamp(l.pts[i] - (dz / e) * o, l.pts[i + 1] + (dx / e) * o, l.pts[i], l.pts[i + 1])) continue;
        side = -s;
        run = 0;
        break;
      }
    }
  }

  // benches round the fountain, looking at it
  if (sq) {
    for (let q = 0; q < 4; q++) {
      const a = 0.95 + (q * Math.PI) / 2;
      const x = sq.x + Math.cos(a) * (sq.r - 1.1);
      const z = sq.z + Math.sin(a) * (sq.r - 1.1);
      if (L.lanes.every((l) => fromLine(l.pts, x, z) > l.half + 1.2)) out.benches.push({ x, z, rot: Math.atan2(sq.x - x, sq.z - z) });
    }
  }

  const S = HOUSE_SCALE;
  for (const h of houses) {
    if (h.role === 'church' || h.role === 'lodge') continue;
    const own = mulberry32(h.seed * 7 + 3);
    const bl = blocks.get(h)!;
    const x0 = Math.min(...bl.map((b) => b.x0));
    const x1 = Math.max(...bl.map((b) => b.x1));
    const z0 = Math.min(...bl.map((b) => b.z0));
    const z1 = Math.max(...bl.map((b) => b.z1));
    // the garden: round three sides of the house, wider on one, open to the lane in front
    const wide = own() < 0.5 ? -1 : 1;
    const gx0 = x0 - (wide < 0 ? 4.6 : 2.4) - own();
    const gx1 = x1 + (wide > 0 ? 4.6 : 2.4) + own();
    const gz0 = z0 - 2.8 - own() * 2;
    const gz1 = z1 + 0.6;
    const kind = [0, 0, 1, 1, 2][Math.floor(own() * 5)];
    const fenced = own() < 0.8;
    const doorX = doorOf(h)[0];
    if (fenced) {
      // (in the front only the corners: the door, the yard and the shop window stay open)
      const runs: [number, number, number, number][] = [
        [gx0, gz1, gx0, gz0],
        [gx0, gz0, gx1, gz0],
        [gx1, gz0, gx1, gz1],
        [gx0, gz1, Math.min(x0 - 0.3, doorX - 2.6), gz1],
        [Math.max(x1 + 0.3, doorX + 2.6), gz1, gx1, gz1],
      ];
      for (const [ax, az, bx, bz] of runs) {
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1.5) continue;
        const n = Math.max(1, Math.round(len / 1.55));
        let run: Yards['fences'] = [];
        const done = (): void => {
          // (no stray piece on its own)
          if (run.length > 1) out.fences.push(...run);
          run = [];
        };
        for (let i = 0; i < n; i++) {
          const p = houseLocal(h, ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n);
          const q = houseLocal(h, ax + ((bx - ax) * (i + 1)) / n, az + ((bz - az) * (i + 1)) / n);
          const mx = (p[0] + q[0]) / 2;
          const mz = (p[1] + q[1]) / 2;
          if (lane(mx, mz) < 1.5 || wall(mx, mz) < 1 || !free(mx, mz)) {
            done();
            continue;
          }
          // (neighbours' gardens share a fence: the second one stops at the first)
          if (out.fences.some((f) => Math.hypot((f.ax + f.bx) / 2 - mx, (f.az + f.bz) / 2 - mz) < 1.6 && Math.hypot(f.ax - q[0], f.az - q[1]) > 0.1 && Math.hypot(f.bx - p[0], f.bz - p[1]) > 0.1)) {
            done();
            continue;
          }
          run.push({ ax: p[0], az: p[1], bx: q[0], bz: q[1], kind });
        }
        done();
      }
    }
    // a tree or two at the back and on the wide side
    const spots: [number, number][] = [
      [wide > 0 ? gx1 - 1.5 : gx0 + 1.5, gz0 + 1.6],
      [wide > 0 ? gx1 - 1.7 : gx0 + 1.7, (z0 + z1) / 2 + own() * 2],
      [wide > 0 ? gx0 - 1.4 : gx1 + 1.4, gz0 - 1.4],
      [(x0 + x1) / 2 + (own() - 0.5) * 5, gz0 - 2.2],
    ];
    for (const [lx, lz] of spots) {
      if (own() < 0.38) continue;
      const [x, z] = houseLocal(h, lx, lz);
      if (lane(x, z) < 2.2 || wall(x, z) < 2.3 || !free(x, z) || out.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 4.5)) continue;
      const high = world.heightAt(x, z) > world.treeline - 250;
      out.trees.push({ x, z, size: 0.4 + own() * 0.28, shape: high || own() < 0.45 ? Math.floor(own() * 3) : 3 });
    }
    // what was shovelled off the way to the door lies either side of it
    const [dx, dz] = doorOf(h);
    for (const s of [-1, 1]) {
      const [x, z] = houseLocal(h, dx + s * (1.9 + own() * 0.4), dz + 2.3 + own() * 0.8);
      if (own() < 0.85 && wall(x, z) > 0.7 && lane(x, z) > -0.9) out.heaps.push({ x, z, r: (0.95 + own() * 0.5) * S * 0.8, h: 0.6 + own() * 0.5 });
    }
  }
  // and here and there along the lanes
  for (const l of L.lanes) {
    for (let i = 4; i + 5 < l.pts.length; i += 2) {
      if (rnd() > 0.2) continue;
      const dx = l.pts[i + 2] - l.pts[i];
      const dz = l.pts[i + 3] - l.pts[i + 1];
      const e = Math.hypot(dx, dz) || 1;
      const o = (l.half + 0.9) * (rnd() < 0.5 ? 1 : -1);
      const x = l.pts[i] - (dz / e) * o;
      const z = l.pts[i + 1] + (dx / e) * o;
      if (lane(x, z) < 0.4 || wall(x, z) < 1.4 || out.lamps.some((p) => Math.hypot(p.x - x, p.z - z) < 2)) continue;
      out.heaps.push({ x, z, r: 0.9 + rnd() * 0.9, h: 0.35 + rnd() * 0.45 });
    }
  }
  return out;
}
