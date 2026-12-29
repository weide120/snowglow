import { layoutHouses } from './houses';
import { layoutLanes } from './lanes';
import { layoutYards } from './yards';
import { Simplex2 } from '../core/noise';
import { hash2, lerp, smoothstep } from '../core/rng';
import { OUTER_CELL, World } from './terrain';

export const TREE_VARIANTS = 4;
/** Trees are drawn larger than life so the forest reads from a tycoon camera. */
export const TREE_SCALE = 1.7;
/** floats per tree: x, y, z, scale, rotation, variant, tint */
export const TREE_STRIDE = 7;
/** floats per rock: x, y, z, scale, rotation, squash, tint */
export const ROCK_STRIDE = 7;

/** Width of the band of real trees drawn outside the playable square. */
export const RING_WIDTH = 2560;
/** Resolution of the forest mask covering the playable square plus that band. */
export const RING_MASK = 512;

export interface Scatter {
  /** per grid cell 0..1 */
  forestDensity: Float32Array;
  trees: Float32Array;
  treeCount: number;
  /** distant trees outside the playable square, same layout as `trees` */
  outerTrees: Float32Array;
  outerTreeCount: number;
  /** forest cover of the surrounding band, RING_MASK squared; inside the playable square zero, but for the points along the border, which repeat the band's edge */
  ringDensity: Float32Array;
  rocks: Float32Array;
  rockCount: number;
  treelineAt(x: number, z: number): number;
}

export function scatterWorld(world: World): Scatter {
  const n = world.grid;
  const cell = world.cell;
  const half = world.size / 2;
  const h = world.heights;
  const nA = new Simplex2(world.seed * 13 + 101);
  const nB = new Simplex2(world.seed * 13 + 102);

  const treelineAt = (x: number, z: number) => world.treeline + 110 * nA.noise(x / 800, z / 800);

  /** Where forest wants to grow, before anything is cleared for the resort. */
  const naturalDensity = (x: number, z: number, hh: number, s: number) => {
    const tl = treelineAt(x, z);
    const aAlt = 1 - smoothstep(tl - 200, tl, hh);
    const aSlope = 1 - smoothstep(0.66, 0.92, s);
    const clear = smoothstep(-0.42, 0.0, nB.fbm(x / 560, z / 560, 3));
    // the valley floor is mostly open meadow with scattered copses
    const floor = smoothstep(world.village.y + 6, world.village.y + 70, hh);
    const copse = smoothstep(0.25, 0.5, nA.fbm(x / 240 + 31, z / 240, 2));
    return aAlt * aSlope * clear * Math.max(floor, copse * 0.8);
  };

  const forestDensity = new Float32Array(n * n);
  for (let j = 1; j < n - 1; j++) {
    const z = j * cell - half;
    for (let i = 1; i < n - 1; i++) {
      const x = i * cell - half;
      const k = j * n + i;
      const hh = h[k];
      const gx = (h[k + 1] - h[k - 1]) / (2 * cell);
      const gz = (h[k + n] - h[k - n]) / (2 * cell);
      const s = Math.hypot(gx, gz);
      let d = naturalDensity(x, z, hh, s);
      // keep the village and the lake clear. Runs and lift lines are cut later, by the resort.
      d *= 1 - smoothstep(0.0, 0.5, world.padCover[k]);
      if (hh < world.lake.level + 1.2) d = 0;
      forestDensity[k] = d;
    }
  }

  const densityAt = (x: number, z: number) => {
    const i = Math.round((x + half) / cell);
    const j = Math.round((z + half) / cell);
    if (i < 1 || j < 1 || i >= n - 1 || j >= n - 1) return 0;
    return forestDensity[j * n + i];
  };

  // Trees on a jittered grid.
  const spacing = 14;
  const m = Math.floor(world.size / spacing);
  const trees: number[] = [];
  for (let j = 2; j < m - 2; j++) {
    for (let i = 2; i < m - 2; i++) {
      const jx = hash2(i, j, 1);
      const jz = hash2(i, j, 2);
      const x = (i + jx) * spacing - half;
      const z = (j + jz) * spacing - half;
      const d = densityAt(x, z);
      if (d <= 0.02) continue;
      if (hash2(i, j, 3) > Math.pow(d, 0.7) * 0.94) continue;
      const y = world.heightAt(x, z);
      const tl = treelineAt(x, z);
      const stunt = lerp(1, 0.5, smoothstep(tl - 260, tl, y));
      const r = hash2(i, j, 4);
      const scale = (0.72 + r * r * 0.75) * stunt * TREE_SCALE;
      // broadleaf only low down; mix conifer shapes elsewhere
      const low = 1 - smoothstep(world.village.y + 40, world.village.y + 260, y);
      const v = hash2(i, j, 5);
      let variant: number;
      if (v < low * 0.3) variant = 3;
      else if (v < 0.52) variant = 0;
      else if (v < 0.84) variant = 1;
      else variant = 2;
      trees.push(x, y - 0.25, z, scale, hash2(i, j, 6) * 6.2832, variant, hash2(i, j, 7));
    }
  }

  // The surrounding band: the coarse far terrain carries real trees for a couple of kilometres
  // so the forest does not stop at the edge of the playable square.
  const oc = OUTER_CELL;
  const reach = half + RING_WIDTH;
  const og = Math.round((reach * 2) / oc) + 3; // one spare row each side for gradients
  const o0 = -reach - oc;
  const oh = new Float32Array(og * og);
  for (let j = 0; j < og; j++) for (let i = 0; i < og; i++) oh[j * og + i] = world.regional(o0 + i * oc, o0 + j * oc);
  // (o0 is a whole, even number of cells from the far mesh's corner, so diagonal parity matches)
  /** Height on the far mesh's triangles, and its slope, at a point outside the square. */
  const outerSample = (x: number, z: number, out: { y: number; s: number }) => {
    const fx0 = (x - o0) / oc;
    const fz0 = (z - o0) / oc;
    const i = Math.min(og - 2, Math.max(0, Math.floor(fx0)));
    const j = Math.min(og - 2, Math.max(0, Math.floor(fz0)));
    const fx = fx0 - i;
    const fz = fz0 - j;
    const a = oh[j * og + i];
    const b = oh[j * og + i + 1];
    const c = oh[(j + 1) * og + i];
    const d = oh[(j + 1) * og + i + 1];
    let gx: number;
    let gz: number;
    if ((i + j) & 1) {
      if (fx + fz < 1) { out.y = a + (b - a) * fx + (c - a) * fz; gx = b - a; gz = c - a; }
      else { out.y = d + (c - d) * (1 - fx) + (b - d) * (1 - fz); gx = d - c; gz = d - b; }
    } else if (fx > fz) { out.y = a + (b - a) * fx + (d - b) * fz; gx = b - a; gz = d - b; }
    else { out.y = a + (c - a) * fz + (d - c) * fx; gx = d - c; gz = c - a; }
    out.s = Math.hypot(gx, gz) / oc;
  };
  const smp = { y: 0, s: 0 };
  const outside = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z)) - half;
  const outerDensityAt = (x: number, z: number) => {
    const dOut = outside(x, z);
    if (dOut <= 0 || dOut >= RING_WIDTH) return 0;
    outerSample(x, z, smp);
    return naturalDensity(x, z, smp.y, smp.s) * (1 - smoothstep(RING_WIDTH * 0.5, RING_WIDTH, dOut));
  };
  const ringDensity = new Float32Array(RING_MASK * RING_MASK);
  // (The mask is read with soft edges, and only outside the square. A point of it that lies just inside
  // the border therefore carries the cover of the ground just outside: left at nothing, it would thin the
  // forest floor along the border into a pale line.)
  const ringCell = (reach * 2) / RING_MASK;
  for (let j = 0; j < RING_MASK; j++) {
    const z = ((j + 0.5) / RING_MASK) * reach * 2 - reach;
    for (let i = 0; i < RING_MASK; i++) {
      const x = ((i + 0.5) / RING_MASK) * reach * 2 - reach;
      const dOut = outside(x, z);
      const out = dOut <= 0 && dOut > -2 * ringCell ? (half + 1) / Math.max(Math.abs(x), Math.abs(z)) : 1;
      ringDensity[j * RING_MASK + i] = outerDensityAt(x * out, z * out);
    }
  }
  // sparser and a little larger than the playable forest: these are only ever seen from afar
  const outerTrees: number[] = [];
  const os = 24;
  const om = Math.floor((reach * 2) / os);
  for (let j = 0; j < om; j++) {
    for (let i = 0; i < om; i++) {
      const x = (i + hash2(i, j, 21)) * os - reach;
      const z = (j + hash2(i, j, 22)) * os - reach;
      if (outside(x, z) <= 1) continue;
      const d = outerDensityAt(x, z);
      if (d <= 0.02) continue;
      if (hash2(i, j, 23) > Math.pow(d, 0.7) * 0.94) continue;
      const y = smp.y;
      const tl = treelineAt(x, z);
      const stunt = lerp(1, 0.5, smoothstep(tl - 260, tl, y));
      const r = hash2(i, j, 24);
      const scale = (0.72 + r * r * 0.75) * stunt * TREE_SCALE * 1.45;
      const low = 1 - smoothstep(world.village.y + 40, world.village.y + 260, y);
      const v = hash2(i, j, 25);
      const variant = v < low * 0.3 ? 3 : v < 0.52 ? 0 : v < 0.84 ? 1 : 2;
      outerTrees.push(x, y - 0.4, z, scale, hash2(i, j, 26) * 6.2832, variant, hash2(i, j, 27));
    }
  }

  // Boulders: below crags, along the treeline and scattered on open ground.
  const rocks: number[] = [];
  const rs = 26;
  const rm = Math.floor(world.size / rs);
  for (let j = 2; j < rm - 2; j++) {
    for (let i = 2; i < rm - 2; i++) {
      const x = (i + hash2(i, j, 11)) * rs - half;
      const z = (j + hash2(i, j, 12)) * rs - half;
      const s = world.slopeAt(x, z);
      const y = world.heightAt(x, z);
      const tl = treelineAt(x, z);
      const nearCrag = smoothstep(0.5, 0.85, s) * (1 - smoothstep(0.95, 1.3, s));
      const alpine = smoothstep(tl - 150, tl + 150, y) * 0.35;
      const k = Math.round((z + half) / cell) * n + Math.round((x + half) / cell);
      // (real country is steep over half its ground, not only under its crags, and much of that
      // is forest: fewer there, and fewest among the trees)
      const crag = world.shape === 'real' ? 0.3 * (1 - 0.85 * Math.min(1, forestDensity[k])) : 0.75;
      const p = Math.max(nearCrag * crag, alpine, 0.035);
      if (hash2(i, j, 13) > p) continue;
      if (world.padCover[k] > 0.02) continue;
      if (y < world.lake.level + 1) continue;
      const big = hash2(i, j, 14);
      const scale = 0.9 + big * big * big * 6.5;
      rocks.push(x, y - scale * 0.18, z, scale, hash2(i, j, 15) * 6.2832, 0.55 + hash2(i, j, 16) * 0.5, hash2(i, j, 17));
    }
  }

  // the village's houses, laid out here because the lone farms need to know where the forest is:
  // the same list for the simulation, which may not build over them, and for the picture
  if (!world.houses.length) {
    world.houses = layoutHouses(world, forestDensity);
    world.lanes = layoutLanes(world, world.houses);
    world.yards = world.lanes && layoutYards(world, world.houses, world.lanes);
    for (const o of world.houses) world.obstacles.push({ x: o.x, z: o.z, r: o.r });
  }

  // the trees of the gardens are of the forest's kinds, smaller, and drawn with it
  for (const t of world.yards?.trees ?? []) trees.push(t.x, world.heightAt(t.x, t.z) - 0.15, t.z, t.size * TREE_SCALE, (t.x * 1.7) % 6.2832, t.shape, Math.abs(t.z * 0.37) % 1);

  return {
    forestDensity,
    trees: new Float32Array(trees),
    treeCount: trees.length / TREE_STRIDE,
    outerTrees: new Float32Array(outerTrees),
    outerTreeCount: outerTrees.length / TREE_STRIDE,
    ringDensity,
    rocks: new Float32Array(rocks),
    rockCount: rocks.length / ROCK_STRIDE,
    treelineAt,
  };
}
