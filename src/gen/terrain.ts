import type { House } from './houses';
import type { VillageLanes } from './lanes';
import type { Yards } from './yards';
import { Simplex2 } from '../core/noise';
import { clamp, lerp, mulberry32, smoothstep } from '../core/rng';
import { erode, relaxSlopes } from './erosion';
import { coarseAt, realBySeed, realGround } from './real';
import { extractRoute, gradingPitch, resample, routeCost, routeField, smoothPath, splineThrough } from './route';

export const WORLD_SIZE = 5760; // metres, playable square
export const GRID = 721; // samples per side -> 8 m cells
export const CELL = WORLD_SIZE / (GRID - 1);
/** cell size of the coarse far terrain; the playable square is a whole number of these */
export const OUTER_CELL = 160;
const VALLEY_FLOOR = 1040;

/** What the generator suggests as a first lift and first runs. The resort builds them like any other. */
export interface StarterPlan {
  liftBase: { x: number; z: number };
  liftTop: { x: number; z: number };
  runs: { name: string; width: number; /** x,z control points from top to bottom */ points: number[] }[];
}

export interface World {
  seed: number;
  /** the basic form of this mountain */
  shape: ShapeId;
  /** unit vector on the map from the village toward the mountain side behind it */
  uphill: { x: number; z: number };
  size: number;
  grid: number;
  cell: number;
  heights: Float32Array;
  minH: number;
  maxH: number;
  summit: { x: number; y: number; z: number };
  /**
   * Where visitors arrive and leave, and where the valley's services are: on most mountains the
   * village. On a mountain whose village stands up high (`hamlet`) it is a meadow by the valley
   * road until the player builds a car park, which then moves it to where the car park stands.
   */
  village: { x: number; y: number; z: number; r: number };
  /** how visitors arrive: at the village, or at a car park the player has to build by the valley road */
  arrival: 'village' | 'carpark';
  /** a village up on the mountain, with its church: part of the mountain, not the way in */
  hamlet: { x: number; y: number; z: number; r: number } | null;
  /** the valley road as x,z pairs, where the map has one */
  road: number[];
  /** where the forest ends, m above the sea; the three tones of this mountain's rock */
  treeline: number;
  rockTones: [string, string, string];
  lake: { x: number; z: number; level: number; rx: number; rz: number };
  /** a high, gentle shoulder that makes a good first top station */
  topStation: { x: number; y: number; z: number };
  starter: StarterPlan;
  /** the mountain as generated, before any landscaping */
  baseHeights: Float32Array;
  /** per grid cell: piste coverage 0..1. Written by the resort. */
  pisteCover: Float32Array;
  /** per grid cell: signed distance across the nearest run, in metres. Written by the resort. */
  pisteLat: Float32Array;
  /** per grid cell: difficulty of the nearest run, 0 green .. 3 black. Written by the resort. */
  pisteClass: Uint8Array;
  /** per grid cell: 0..1, snow kept on the piste by machines whatever the snow line does. Written by the resort. */
  pisteSnow: Float32Array;
  /** 0..255: new snow lying over what the snowcats have rolled on a run */
  pisteSoft: Uint8Array;
  /** per grid cell: 0..255, how far skis have chopped the surface of the run here. Written by the resort. */
  pisteWear: Uint8Array;
  /** per grid cell: 0..254, how thin the snow on the run is here: 0 good cover, 152 at the least a run may open with, 254 none. Written by the resort. */
  pisteThin: Uint8Array;
  /** per grid cell: the snow on the run that lies here, in steps of 2 cm (254 = 5 m or more); 255 where no run's snow is known */
  pisteDeep: Uint8Array;
  /** per grid cell: 1 where trees and boulders have been removed. Written by the resort. */
  cleared: Uint8Array;
  /** per grid cell: the village's open ground 0..1 */
  padCover: Float32Array;
  /** per grid cell: 0..1, ground that is built over (the road, car parks, the floors of houses): no grass grows there. A ramp that falls away over one cell beyond the edge. Written by the resort. */
  paved: Float32Array;
  /** per grid cell: 0..1, how much the generator shaped this as broad, even ground */
  easy: Float32Array;
  /** things that must not be built over or dug under: x, z, radius */
  obstacles: { x: number; z: number; r: number }[];
  /** the village's own houses, the church among them (laid out with the forest, in `scatterWorld`) */
  houses: House[];
  /** the lanes between them (laid out at the same time) */
  lanes: VillageLanes | null;
  /** the lamps, fences and garden trees about them */
  yards: Yards | null;
  heightAt(x: number, z: number): number;
  /** returns slope as tan(angle) */
  slopeAt(x: number, z: number): number;
  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void;
  /** large-scale analytic terrain (pre-erosion); valid outside the playable square too */
  regional(x: number, z: number): number;
}

/**
 * Blend the map toward a smoothed copy of itself where `weight` says so: a blur about
 * `radius * 0.9` cells across (three box passes), which erases gullies and small steps.
 */
function blendSmooth(map: Float32Array, n: number, radius: number, weight: Float32Array, strength: number): void {
  let a = map.slice();
  let b = new Float32Array(n * n);
  const win = radius * 2 + 1;
  for (let pass = 0; pass < 3; pass++) {
    // along rows, then along columns, with a running sum and clamped ends
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let q = -radius; q <= radius; q++) sum += a[j * n + Math.min(n - 1, Math.max(0, q))];
      for (let i = 0; i < n; i++) {
        b[j * n + i] = sum / win;
        sum += a[j * n + Math.min(n - 1, i + radius + 1)] - a[j * n + Math.max(0, i - radius)];
      }
    }
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let q = -radius; q <= radius; q++) sum += b[Math.min(n - 1, Math.max(0, q)) * n + i];
      for (let j = 0; j < n; j++) {
        a[j * n + i] = sum / win;
        sum += b[Math.min(n - 1, j + radius + 1) * n + i] - b[Math.max(0, j - radius) * n + i];
      }
    }
  }
  for (let k = 0; k < map.length; k++) {
    const w = weight[k] * strength;
    if (w > 0) map[k] += (a[k] - map[k]) * w;
  }
  void b;
}

/**
 * Let the easy ground settle to an even, moderate pitch, as a scree slope or a pasture does:
 * wherever it is steeper than its angle of repose, material slides down. The result is broad
 * shelves a run lies well on, with the height they gave up taken by steeper belts above and
 * below them. Done on a coarse copy, because whole hillsides have to move, and only the
 * change is carried back, so the fine relief stays.
 */
function settleEasyGround(map: Float32Array, n: number, cell: number, ease: Float32Array, rock: Float32Array, pitch: Float32Array): void {
  const F = 8;
  const m = Math.floor((n - 1) / F) + 1;
  const coarse = new Float32Array(m * m);
  const limit = new Float32Array(m * m);
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) {
      // mean of the block, so one gully does not stand for the hillside
      let s = 0;
      let c = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = Math.min(n - 1, Math.max(0, i * F + di * 3));
          const jj = Math.min(n - 1, Math.max(0, j * F + dj * 3));
          s += map[jj * n + ii];
          c++;
        }
      }
      coarse[j * m + i] = s / c;
    }
  }
  const before = coarse.slice();
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) {
      const at = Math.min(n - 1, j * F) * n + Math.min(n - 1, i * F);
      const e = ease[at];
      // each easy stretch has a pitch of its own, from nursery meadow to a good red; rough ground
      // settles too, at a pitch that can still be skied, and only bare rock stands as steep as it likes
      const repose = pitch[at];
      const rough = lerp(0.42, 1.6, smoothstep(0.15, 0.6, rock[at]));
      limit[j * m + i] = lerp(rough, repose, smoothstep(0.02, 0.8, e)) * cell * F;
    }
  }
  const delta = new Float32Array(m * m);
  // all eight neighbours, so a hillside that faces a diagonal settles to the same pitch
  const nb = [1, -1, m, -m, m + 1, m - 1, -m + 1, -m - 1];
  const reachOf = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
  const active: number[] = [];
  for (let j = 1; j < m - 1; j++) for (let i = 1; i < m - 1; i++) active.push(j * m + i);
  for (let it = 0; it < 1400; it++) {
    for (const k of active) {
      const lim = limit[k];
      const h = coarse[k];
      for (let q = 0; q < 8; q++) {
        const k2 = k + nb[q];
        const diff = h - coarse[k2] - lim * reachOf[q];
        if (diff > 0) {
          const move = diff * 0.1;
          delta[k] -= move;
          delta[k2] += move;
        }
      }
    }
    for (let k = 0; k < coarse.length; k++) {
      coarse[k] += delta[k];
      delta[k] = 0;
    }
  }
  // carry the change back, fading it out toward the edge of the map where the far terrain joins
  for (let j = 0; j < n; j++) {
    const fj = Math.min(m - 1.001, j / F);
    const j0 = Math.floor(fj);
    const tj = fj - j0;
    for (let i = 0; i < n; i++) {
      const fi = Math.min(m - 1.001, i / F);
      const i0 = Math.floor(fi);
      const ti = fi - i0;
      const k = j0 * m + i0;
      const d = (coarse[k] - before[k]) * (1 - ti) * (1 - tj) + (coarse[k + 1] - before[k + 1]) * ti * (1 - tj) + (coarse[k + m] - before[k + m]) * (1 - ti) * tj + (coarse[k + m + 1] - before[k + m + 1]) * ti * tj;
      const edge = smoothstep(0, 500, Math.min(i, j, n - 1 - i, n - 1 - j) * cell);
      map[j * n + i] += d * edge;
    }
  }
}

/** The basic form of a mountain. Each mountain number has one, so the same number is always the same mountain. */
export type ShapeId = 'valley' | 'horseshoe' | 'peak' | 'twin' | 'shelf' | 'dome' | 'volcano' | 'towers' | 'fells' | 'sanctuary' | 'real';
export const SHAPES: Record<ShapeId, { name: string; about: string }> = {
  valley: { name: 'Long valley', about: 'A village in a long valley, under one broad mountain side that climbs in benches to a far crest.' },
  horseshoe: { name: 'Horseshoe', about: 'A high village at the head of its valley, with ridges on three sides and runs coming in from all of them.' },
  peak: { name: 'Lone peak', about: 'One summit above everything. The ground falls away from it on every side, down to a valley that curves round its foot.' },
  twin: { name: 'Two valleys', about: 'A massif between two valleys that meet: two ways down, and room for a second base one day.' },
  shelf: { name: 'High shelf', about: 'A steep wooded wall behind the village and a wide, open shelf above it. The best skiing starts where the first lift ends.' },
  dome: { name: 'Round top', about: 'A wooded dome with a broad, bald top where lifts from every side can meet. Gentle at the foot and on top, steepest half-way up. After the round mountains of South Tyrol.' },
  volcano: { name: 'Sleeping volcano', about: 'One even cone with a crater in its top: wide, gentle skirts below, steeper the higher you climb, and nothing to break the wind. After the snow volcanoes of Hokkaido.' },
  towers: { name: 'Pale towers', about: 'Rolling high pastures under rock towers that stand free of each other. The skiing winds between the walls. After the Dolomites.' },
  fells: { name: 'Northern fells', about: 'Low, bare, rounded tops above a long lake, and a forest that ends early. Gentle, wide and open to the weather. After the fells of Scandinavia.' },
  sanctuary: { name: 'Village on the mountain', about: 'An old village and its church stand on top of the mountain; the valley below has only a road. The resort begins where you build a car park. After Monte Lussari above Tarvisio.' },
  real: { name: 'A real place', about: 'A square of real country, as it was measured.' },
};
/** The forms the first mountains came in; numbers under 10,000 keep to these, so an old number is still the same mountain. */
export const SHAPE_ORDER: ShapeId[] = ['horseshoe', 'peak', 'valley', 'twin', 'shelf'];
/** Every form, in the order a new game's menu offers them. */
export const SHAPE_ALL: ShapeId[] = [...SHAPE_ORDER, 'dome', 'volcano', 'towers', 'fells', 'sanctuary'];
export function shapeOf(seed: number): ShapeId {
  const s = Math.floor(seed);
  if (realBySeed(s)) return 'real';
  if (s >= 10000) return SHAPE_ALL[s % SHAPE_ALL.length];
  return SHAPE_ORDER[((s % 5) + 5) % 5];
}
/** A number for a new mountain of a given form (or of any). */
export function seedFor(shape: ShapeId | null, not = 0): number {
  for (;;) {
    const s = 10000 + Math.floor(Math.random() * 90000);
    if (s !== not && (!shape || shapeOf(s) === shape)) return s;
  }
}

export function generateWorld(seed: number, onProgress?: (label: string) => void): World {
  const shape = shapeOf(seed);
  // A real place: its heights come from a map file, which has to be read before this is called.
  // Its village is sited from the map's own word; no valley, lake or road is invented for it.
  const realMap = shape === 'real' ? realBySeed(seed) : null;
  const real = realMap ? realGround(realMap.seed) : null;
  if (realMap && !real) throw new Error(`The measured ground of ${realMap.name} has not been read`);
  // (its square can be larger than a generated mountain's: the cells stay 8 m and the grid grows)
  const n = real ? real.n : GRID;
  const HALF = ((n - 1) * CELL) / 2;
  const nWarpA = new Simplex2(seed * 7 + 1);
  const nWarpB = new Simplex2(seed * 7 + 2);
  const nRidge = new Simplex2(seed * 7 + 3);
  const nDetail = new Simplex2(seed * 7 + 4);
  const nMisc = new Simplex2(seed * 7 + 5);
  const nEase = new Simplex2(seed * 7 + 6);
  const rnd = mulberry32(seed * 977 + 13);

  // The mountain is described in its own frame: `a` runs along the valley, `b` across it, and the
  // main side rises toward -b. The frame is turned so that the big face looks somewhere between
  // east, south and west: toward the sun for some part of the day.
  // (the massif between two valleys sits in a corner of the map, so that frame is turned by quarter turns only)
  const turn = rnd();
  const theta = shape === 'twin' ? (turn < 0.5 ? 0 : Math.PI / 2) + (turn * 7.3 % 1 - 0.5) * 0.36 : (turn - 0.5) * 3.2;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const toX = (a: number, b: number) => a * cosT - b * sinT;
  const toZ = (a: number, b: number) => a * sinT + b * cosT;
  const phase = rnd() * 6.28;
  const benchPhase = rnd() * 6.28;
  const r1 = rnd();
  const r2 = rnd();
  const r3 = rnd();
  const r4 = rnd();

  /** distance from the valley line to the crest, m; height gained over it, m; how many benches on the way; how marked they are */
  let U = 3950;
  let H = 1130;
  let benches = 3;
  let benchDepth = 0.45;
  /** how tall the rock wall at the crest stands, 1 = some 200 to 500 m */
  let wallHeight = 1;
  /** how marked the ridges and bowls are, and how much rock breaks through on them */
  let roughAmt = 1;
  let cragAmt = 1;
  /** how fast the ground falls away behind the crest, and how far it falls (as a share of the climb) */
  let behind = 0.7;
  let behindFloor = 0.6;
  let treeline = 1830;
  let rockTones: [string, string, string] = ['#57524f', '#8c837a', '#9b866c'];
  // forms that share a plan: a ring valley round one mountain, or one long valley under a mountain side
  const ring = shape === 'peak' || shape === 'dome' || shape === 'volcano';
  const line = shape === 'valley' || shape === 'shelf' || shape === 'towers' || shape === 'fells' || shape === 'sanctuary';
  /** where the valley line lies across the frame */
  const B0 = 1650 + (r1 - 0.5) * 120;
  const valleyLine = (a: number) => B0 + 170 * Math.sin(a / 2100 + phase) + 70 * Math.sin(a / 830 + phase * 2.3);
  /** extra height at the tops: a, b, metres, spread */
  const tops: { a: number; b: number; amp: number; sig: number }[] = [];
  // horseshoe: the head of the valley; peak: the summit
  let headA = 0;
  let headB = 0;
  let stretch = 1;
  if (shape === 'valley') {
    tops.push({ a: (r2 - 0.5) * 1800, b: B0 - U + 150, amp: 130, sig: 950 });
  } else if (shape === 'shelf') {
    H = 1130;
    benches = 4;
    benchDepth = 0.28;
    tops.push({ a: (r2 - 0.5) * 2000, b: B0 - U + 100, amp: 130, sig: 800 });
  } else if (shape === 'horseshoe') {
    U = 2800;
    H = 880;
    wallHeight = 0.9;
    benches = 2;
    benchDepth = 0.42;
    headA = (r2 - 0.5) * 300;
    headB = 650 + (r3 - 0.5) * 200;
    stretch = 1.05 + r4 * 0.2;
    // two or three tops on the rim
    const first = -1.1 + r3 * 0.5;
    for (let q = 0; q < 3; q++) {
      const ang = first + q * (0.9 + r4 * 0.25);
      tops.push({ a: headA + (Math.sin(ang) * U) / stretch, b: headB - Math.cos(ang) * U, amp: q === 1 ? 150 : 80 + r2 * 60, sig: 620 });
    }
  } else if (shape === 'peak') {
    U = 3900;
    H = 1060;
    wallHeight = 0.7;
    headA = (r2 - 0.5) * 700;
    headB = B0 - U;
    tops.push({ a: headA, b: headB, amp: 330, sig: 560 });
  } else if (shape === 'dome') {
    // a round mountain with a level top: no wall, no crags, forest to near the top
    // (the whole dome stands inside the map, so that it can be built on from every side)
    U = 3000;
    H = 1020;
    wallHeight = 0;
    benches = 2;
    benchDepth = 0.26;
    roughAmt = 0.4;
    cragAmt = 0;
    headA = (r2 - 0.5) * 600;
    headB = B0 - U;
  } else if (shape === 'volcano') {
    // an even cone: no benches, shallow gullies, dark rock
    // (small enough round that the whole cone, crater and all, stands inside the map)
    U = 2800;
    H = 1320;
    wallHeight = 0;
    benches = 1;
    benchDepth = 0;
    roughAmt = 0.22;
    cragAmt = 0.35;
    headA = (r2 - 0.5) * 500;
    headB = B0 - U;
    treeline = 1480;
    rockTones = ['#3b393b', '#5d595a', '#6e5046'];
  } else if (shape === 'towers') {
    // high pastures in broad steps; the towers are set on them once the ground has settled
    H = 800;
    wallHeight = 0;
    benches = 3;
    benchDepth = 0.5;
    roughAmt = 0.62;
    cragAmt = 0.25;
    behind = 0.25;
    behindFloor = 0.8;
    treeline = 1720;
    rockTones = ['#8b8680', '#cfc7b8', '#dcc6a2'];
    tops.push({ a: (r2 - 0.5) * 1500, b: B0 - U + 250, amp: 70, sig: 1100 });
  } else if (shape === 'fells') {
    // low rounded tops with a high, bare upland behind them
    U = 4300;
    H = 700;
    wallHeight = 0;
    benches = 2;
    benchDepth = 0.3;
    roughAmt = 0.4;
    cragAmt = 0;
    behind = 0.14;
    behindFloor = 0.82;
    treeline = 1390;
    rockTones = ['#5a5754', '#84807a', '#7d7466'];
    const first = (r2 - 0.5) * 900 - 1300;
    for (let q = 0; q < 3; q++) tops.push({ a: first + q * (1200 + r3 * 250), b: B0 - U + 350 + (q % 2) * 420 * r4, amp: 120 + 70 * ((q * 0.37 + r3) % 1), sig: 760 + 160 * ((q * 0.61 + r4) % 1) });
  } else if (shape === 'sanctuary') {
    // a wooded mountain with a knoll on top for the village, and a far higher range behind it
    U = 3300;
    H = 780;
    wallHeight = 0;
    benches = 3;
    benchDepth = 0.3;
    roughAmt = 0.5;
    cragAmt = 0.15;
    behind = 0.5;
    behindFloor = 0.86;
    treeline = 1900;
    tops.push({ a: clamp((r2 - 0.5) * 1400, -700, 700), b: B0 - U + 40, amp: 95, sig: 520 });
  } else {
    // two valleys
    tops.push({ a: B0 - U - 100, b: B0 - U - 100, amp: 140, sig: 1000 });
    tops.push({ a: B0 - U * 0.62, b: B0 - U * 0.62, amp: 110, sig: 700 });
  }

  if (realMap) {
    treeline = realMap.treeline;
    rockTones = realMap.rockTones;
  }

  // set by `field`: how far up from the valley line a point lies, and how high the valley floor is there
  let fu = 0;
  let ff = 0;
  const field = (wa: number, wb: number): void => {
    if (line) {
      fu = Math.abs(wb - valleyLine(wa));
      ff = VALLEY_FLOOR - wa * 0.01;
    } else if (shape === 'horseshoe') {
      // the valley comes in from the open side and ends in a round head; its floor climbs toward it
      if (wb >= headB) fu = stretch * Math.abs(wa - headA - 70 * Math.sin(wb / 700 + phase) * smoothstep(0, 700, wb - headB));
      else fu = Math.hypot(stretch * (wa - headA), wb - headB);
      ff = VALLEY_FLOOR + 0.055 * clamp(HALF - Math.max(wb, headB), -700, 4000);
    } else if (ring) {
      // the valley is a ring round the foot of the peak
      const d = Math.hypot(wa - headA, wb - headB);
      // (a volcano stands alone in low country, and a round top has lower neighbours)
      fu = d > U ? (d - U) * (shape === 'volcano' ? 0.3 : shape === 'dome' ? 0.62 : 1) : U - d;
      ff = VALLEY_FLOOR - wa * 0.006;
    } else {
      // two valleys that meet at one corner; the massif fills the angle between them
      const dA = Math.abs(wb - valleyLine(wa));
      const dB = Math.abs(wa - (B0 + 150 * Math.sin(wb / 1900 + phase * 1.7)));
      const k = 260;
      const m = Math.max(k - Math.abs(dA - dB), 0) / k;
      fu = Math.max(0, Math.min(dA, dB) - m * m * k * 0.25);
      ff = VALLEY_FLOOR + 0.012 * clamp(B0 - (dA < dB ? wa : wb), -500, 4500);
    }
  };

  /** Share of the height gained at a share of the way up, 0..1 each: gentle at the foot, steeper toward the top. */
  const SHELF: [number, number][] = [[0, 0], [0.34, 0.37], [0.83, 0.72], [1, 1]];
  const pieces = (s: number): number => {
    if (s <= 0) return 0;
    for (let q = 1; q < SHELF.length; q++) if (s <= SHELF[q][0]) return lerp(SHELF[q - 1][1], SHELF[q][1], (s - SHELF[q - 1][0]) / (SHELF[q][0] - SHELF[q - 1][0]));
    return 1 + (s - 1) * 1.65;
  };
  const climb = (s: number): number => {
    if (shape === 'shelf') return (pieces(s - 0.045) + 2 * pieces(s) + pieces(s + 0.045)) / 4;
    const c = clamp(s, 0, 1.4);
    // a dome: gentle at the foot, steepest half-way up, level on top
    if (shape === 'dome') return c >= 1 ? 1 : lerp(c, c * c * (3 - 2 * c), 0.85);
    // a cone: the higher, the steeper
    // (cut off where the crater's rim is: the bowl is sunk into the level top)
    if (shape === 'volcano') return Math.pow(Math.min(c, 0.83), 1.65);
    // fells: steepest at the foot, rounding off to a level top
    if (shape === 'fells') return c >= 1 ? 1 + (c - 1) * 0.3 : 1 - Math.pow(1 - c, 1.5);
    return Math.pow(c, 1.2);
  };

  /**
   * Easy ground, 0..1. Over half of the mountain comes in broad, even flanks, shoulders and
   * bowls, the kind of ground a run lies well on, all the way up to under the summit ridge;
   * the rest stays as rough as mountains are. `t` is how far up from the valley the point is.
   */
  const easeOf = (wx: number, wz: number, t: number): number =>
    smoothstep(-0.34 + 0.2 * t, 0.06 + 0.2 * t, nEase.fbm(wx / 1500 + 3.7, wz / 1500 - 1.9, 2)) *
    smoothstep(0.02, 0.1, t);

  // set by `ground`: how easy the ground is, and how much of a crag
  let gEase = 0;
  let gCrag = 0;
  let gPitch = 0.2;
  const ground = (x: number, z: number): number => {
    const wx = x + 300 * nWarpA.fbm(x / 3100, z / 3100, 2);
    const wz = z + 300 * nWarpB.fbm(x / 3100, z / 3100, 2);
    field(wx * cosT + wz * sinT, -wx * sinT + wz * cosT);
    let s = Math.max(0, fu - 150) / U;
    const t = clamp(s, 0, 1);
    // the summit wall: above the highest shelves the rock rises steeply to a jagged crest, and
    // stands a little way back behind it before the ground falls away
    const wall = smoothstep(0.87, 0.985, s) * (1 - 0.85 * smoothstep(1.0, 1.17, s));
    const crest = smoothstep(0.86, 0.92, s) * (1 - smoothstep(1.12, 1.3, s));
    // behind the crest the ground falls away again, to a far country of middling heights
    const sRaw = s;
    if (s > 1) s = Math.max(behindFloor, 1 - behind * (s - 1));
    const ease = easeOf(wx, wz, t) * (1 - crest);
    // benches: the climb comes in gentler shelves and steeper steps, which wander up and down along the mountain
    const env = smoothstep(0.03, 0.16, s) * (1 - smoothstep(0.93, 1, s));
    const turns = 6.2832 * benches;
    const sb = s + ((benchDepth * env) / turns) * Math.sin(turns * s + benchPhase + 2 * nMisc.fbm(x / 2600 + 31, z / 2600 - 17, 2));
    let h = ff + H * climb(sb);
    // a few broad ridgelines and bowls, strongest high up; on easy ground only the broad forms
    const warp = 130 * (1 - 0.7 * ease);
    const mx = wx + warp * nMisc.fbm(x / 700 + 9, z / 700, 2);
    const mz = wz + warp * nMisc.fbm(x / 700, z / 700 + 5, 2);
    const rough = nRidge.ridged(mx / 3000, mz / 3000, 4, 2.05, 0.42);
    const r = ease > 0.001 ? lerp(rough, nRidge.ridged(mx / 3000, mz / 3000, 1, 2.05, 0.42), ease) : rough;
    h += (r - 0.36) * 340 * roughAmt * (0.06 + 0.94 * t) * (1 - 0.6 * ease);
    if (wall > 0 && wallHeight > 0) {
      // peaks and the notches between them along the crest, and teeth on the peaks
      const peaks = nRidge.ridged(wx / 950 + 7.3, wz / 950 - 2.1, 2, 2.1, 0.5);
      const teeth = nRidge.ridged(wx / 330 - 4.1, wz / 330 + 8.6, 2, 2.2, 0.5);
      h += wall * wallHeight * (150 + 400 * Math.pow(peaks, 1.4) + 70 * teeth);
    }
    for (const p of tops) {
      const dx = wx - toX(p.a, p.b);
      const dz = wz - toZ(p.a, p.b);
      h += p.amp * Math.exp(-(dx * dx + dz * dz) / (2 * p.sig * p.sig));
    }
    let far = 0;
    if (shape === 'volcano') {
      // the crater: a bowl inside a rim that wanders a little; and shallow gullies down the cone
      const dx = wx - toX(headA, headB);
      const dz = wz - toZ(headA, headB);
      const d = Math.hypot(dx, dz);
      const rc = 330 * (1 + 0.2 * nMisc.fbm(wx / 300 + 3, wz / 300 - 8, 2));
      h -= 160 * (1 - smoothstep(0.12 * rc, 0.92 * rc, d));
      h += 50 * Math.exp(-((d - rc) * (d - rc)) / (2 * 80 * 80));
      const gully = Math.abs(Math.sin(Math.atan2(dz, dx) * 8 + 2.5 * nMisc.fbm(wx / 900 + 11, wz / 900, 2)));
      h -= 26 * (1 - gully) * (1 - gully) * smoothstep(0.25, 0.6, t) * (1 - smoothstep(0.9, 1, t));
    } else if (shape === 'sanctuary') {
      // behind the village's top the ground dips to a saddle, then a far higher range of rock rises
      far = smoothstep(1.16, 1.5, sRaw);
      if (far > 0) {
        const peaks = nRidge.ridged(wx / 950 + 7.3, wz / 950 - 2.1, 2, 2.1, 0.5);
        const teeth = nRidge.ridged(wx / 330 - 4.1, wz / 330 + 8.6, 2, 2.2, 0.5);
        h += far * (330 + 520 * Math.pow(peaks, 1.3) + 80 * teeth) + smoothstep(1.4, 2.2, sRaw) * 420;
      }
    }
    // crags on the summit ridge and on the spines that run down from it
    const crag = smoothstep(0.62, 0.9, r) * smoothstep(0.5, 0.85, t) * (1 - ease) * cragAmt;
    h += crag * 110 * (0.5 + 0.5 * nDetail.fbm(x / 170, z / 170, 3));
    // gentle swells on the lower mountain: good ground for runs
    h += 40 * nMisc.fbm(wx / 950, wz / 950, 2) * smoothstep(0.05, 0.4, t) * (1 - smoothstep(0.6, 0.95, t)) * (1 - 0.4 * ease);
    h += nDetail.fbm(x / 260, z / 260, 3) * 9 * (0.3 + t) * (1 - 0.8 * ease);
    gEase = ease;
    // the pitch easy ground lies at here: gentler low down, and different from one shoulder to the next
    gPitch = 0.15 + 0.13 * smoothstep(-0.38, 0.38, nMisc.fbm(x / 1300 + 50, z / 1300 - 50, 2)) + 0.03 * t;
    gCrag = Math.max(far, (1 - ease) * Math.max(0.85 * crest * (wallHeight > 0 ? 1 : 0), smoothstep(0.66, 0.9, r) * smoothstep(0.45, 0.75, t) * cragAmt));
    // a volcano's upper cone is lava and ice: it keeps its steepness, and the skiing is on the skirts below
    if (shape === 'volcano') gCrag = Math.max(gCrag, smoothstep(0.5, 0.68, t));
    return h;
  };
  // (round a mountain of measured ground lies the country as it was measured, more coarsely)
  const regional = real ? (x: number, z: number): number => coarseAt(real, x, z) : (x: number, z: number): number => ground(x, z);

  onProgress?.('Raising the mountain');
  const heights = new Float32Array(n * n);
  const ease = new Float32Array(n * n);
  const rock = new Float32Array(n * n);
  const pitch = new Float32Array(n * n);
  const talusScale = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const z = j * CELL - HALF;
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (real) {
        heights[k] = real.inner[k];
        talusScale[k] = 1;
        continue;
      }
      heights[k] = ground(i * CELL - HALF, z);
      ease[k] = gEase;
      rock[k] = gCrag;
      pitch[k] = gPitch;
      // the angle loose ground comes to rest at: skiable nearly everywhere, steep only where the rock shows
      talusScale[k] = lerp(0.42, 1.25, gCrag) * lerp(1, 0.62, gEase);
    }
  }
  const raw = heights.slice();

  if (real) {
    // Measured ground is left as it is. Toward the edge of the map it goes over to the coarser
    // model of the country round it, which the far terrain is drawn from.
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) raw[j * n + i] = regional(i * CELL - HALF, j * CELL - HALF);
  } else {
    onProgress?.('Carving gullies');
    // Erosion works in cell units so slopes are scale-correct.
    for (let k = 0; k < heights.length; k++) heights[k] /= CELL;
    erode(heights, n, 170000, mulberry32(seed * 31 + 7));
    for (let k = 0; k < heights.length; k++) heights[k] *= CELL;
    // Soften the mountain to skiable angles; leave the crags sharp. Easy ground settles to a
    // gentler angle still, and loses the gullies the rain cut into it.
    relaxSlopes(heights, n, CELL, 36, () => 1, talusScale);
    settleEasyGround(heights, n, CELL, ease, rock, pitch);
    blendSmooth(heights, n, 6, ease, 0.85);
  }
  // Blend back to the analytic terrain at the border so the far terrain lines up.
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const edge = Math.min(i, j, n - 1 - i, n - 1 - j) * CELL;
      const w = smoothstep(0, 360, edge);
      const k = j * n + i;
      heights[k] = lerp(raw[k], heights[k], w);
    }
  }
  // Stitch: the outermost ring follows the far terrain's coarse edge exactly, so no cracks show.
  {
    const per = OUTER_CELL / CELL;
    const edgeH = (x: number, z: number, alongX: boolean): number => {
      const v = alongX ? x : z;
      const a = Math.floor((v + HALF) / OUTER_CELL) * OUTER_CELL - HALF;
      const b = Math.min(a + OUTER_CELL, HALF);
      const f = b > a ? (v - a) / (b - a) : 0;
      return alongX ? lerp(regional(a, z), regional(b, z), f) : lerp(regional(x, a), regional(x, b), f);
    };
    void per;
    for (let i = 0; i < n; i++) {
      const v = i * CELL - HALF;
      heights[i] = edgeH(v, -HALF, true);
      heights[(n - 1) * n + i] = edgeH(v, HALF, true);
      heights[i * n] = edgeH(-HALF, v, false);
      heights[i * n + n - 1] = edgeH(HALF, v, false);
    }
  }

  const sample = (x: number, z: number): number => {
    const fx = clamp((x + HALF) / CELL, 0, n - 1.001);
    const fz = clamp((z + HALF) / CELL, 0, n - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * n + i;
    return (heights[k] * (1 - tx) + heights[k + 1] * tx) * (1 - tz) + (heights[k + n] * (1 - tx) + heights[k + n + 1] * tx) * tz;
  };
  const inside = (x: number, z: number) => x > -HALF && x < HALF && z > -HALF && z < HALF;
  const heightAt = (x: number, z: number) => (inside(x, z) ? sample(x, z) : regional(x, z));
  const slopeAt = (x: number, z: number): number => {
    const e = CELL;
    const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
    const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
    return Math.hypot(gx, gz);
  };
  const normalAt = (x: number, z: number, out: { x: number; y: number; z: number }) => {
    const e = CELL;
    const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
    const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
    const l = 1 / Math.hypot(gx, 1, gz);
    out.x = -gx * l;
    out.y = l;
    out.z = -gz * l;
  };

  /** Smoothly pull terrain toward a target height inside a radius. */
  const flatten = (cx: number, cz: number, rInner: number, rOuter: number, target: number, strength = 1) => {
    const i0 = Math.max(0, Math.floor((cx - rOuter + HALF) / CELL));
    const i1 = Math.min(n - 1, Math.ceil((cx + rOuter + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((cz - rOuter + HALF) / CELL));
    const j1 = Math.min(n - 1, Math.ceil((cz + rOuter + HALF) / CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i * CELL - HALF - cx, j * CELL - HALF - cz);
        const w = (1 - smoothstep(rInner, rOuter, d)) * strength;
        if (w > 0) heights[j * n + i] = lerp(heights[j * n + i], target, w);
      }
    }
  };
  const stampPad = (cx: number, cz: number, rInner: number, rOuter: number) => {
    const i0 = Math.max(0, Math.floor((cx - rOuter + HALF) / CELL));
    const i1 = Math.min(n - 1, Math.ceil((cx + rOuter + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((cz - rOuter + HALF) / CELL));
    const j1 = Math.min(n - 1, Math.ceil((cz + rOuter + HALF) / CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i * CELL - HALF - cx, j * CELL - HALF - cz);
        const w = 1 - smoothstep(rInner, rOuter, d);
        const k = j * n + i;
        if (w > padCover[k]) padCover[k] = w;
      }
    }
  };

  // Rock towers: set on the settled pastures, each a block with near-vertical walls in two
  // lifts, a broken top and a skirt of scree. They stand apart, so that runs can pass between.
  /** per cell: 1 on a tower's walls and top, where nothing is built and nobody skis */
  const towerRock = new Float32Array(n * n);
  if (shape === 'towers') {
    onProgress?.('Raising the towers');
    // one broad massif, two blocks, and a group of three needles: no two mountains' sets alike
    const set: { x: number; z: number; r: number }[] = [];
    const specs: { la: number; up: number; rx: number; rz: number; ht: number }[] = [];
    const slots = [-1750, -600, 550, 1700];
    // which stretch of the mountain side gets which
    const order = [0, 1, 2, 3].sort(() => rnd() - 0.5);
    specs.push({ la: slots[order[0]] + (rnd() - 0.5) * 300, up: 0.7 + rnd() * 0.2, rx: 470 + rnd() * 130, rz: 290 + rnd() * 90, ht: 330 + rnd() * 80 });
    specs.push({ la: slots[order[1]] + (rnd() - 0.5) * 300, up: 0.52 + rnd() * 0.3, rx: 240 + rnd() * 90, rz: 170 + rnd() * 60, ht: 270 + rnd() * 90 });
    specs.push({ la: slots[order[2]] + (rnd() - 0.5) * 300, up: 0.6 + rnd() * 0.34, rx: 220 + rnd() * 100, rz: 150 + rnd() * 70, ht: 250 + rnd() * 110 });
    {
      const la = slots[order[3]] + (rnd() - 0.5) * 300;
      const up = 0.56 + rnd() * 0.3;
      for (let q = 0; q < 3; q++) specs.push({ la: la + (q - 1) * (230 + rnd() * 60), up: up + (rnd() - 0.5) * 0.07, rx: 84 + rnd() * 40, rz: 70 + rnd() * 30, ht: (210 + rnd() * 110) * (q === 1 ? 1.2 : 1) });
    }
    for (let q = 0; q < specs.length; q++) {
      const { la, up, rx, rz, ht } = specs[q];
      const lb = valleyLine(la) - 150 - up * U;
      const cx = toX(la, lb);
      const cz = toZ(la, lb);
      const room = Math.max(rx, rz);
      if (Math.abs(cx) > HALF - 330 - room || Math.abs(cz) > HALF - 330 - room) continue;
      // room to ski between any two (the needles stand close together as a group)
      if (set.some((o) => Math.hypot(o.x - cx, o.z - cz) < (room < 140 && o.r < 140 ? 0 : o.r + room + 230))) continue;
      set.push({ x: cx, z: cz, r: room });
      const rot = rnd() * Math.PI;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const reach = Math.max(rx, rz) * 2.1;
      const i0 = Math.max(2, Math.floor((cx - reach + HALF) / CELL));
      const i1 = Math.min(n - 3, Math.ceil((cx + reach + HALF) / CELL));
      const j0 = Math.max(2, Math.floor((cz - reach + HALF) / CELL));
      const j1 = Math.min(n - 3, Math.ceil((cz + reach + HALF) / CELL));
      // the block stands on a level footing: the ground at its middle
      const foot = sample(cx, cz);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = i * CELL - HALF;
          const z = j * CELL - HALF;
          const u = (x - cx) * cosR + (z - cz) * sinR;
          const v = -(x - cx) * sinR + (z - cz) * cosR;
          const wob = 1 + 0.2 * nMisc.fbm(x / 210 + q * 7.1, z / 210 - q * 3.3, 2);
          const e = Math.pow(Math.pow(Math.abs(u) / rx, 2.6) + Math.pow(Math.abs(v) / rz, 2.6), 1 / 2.6) / wob;
          if (e > 2.05) continue;
          const lower = 1 - smoothstep(0.88, 1.0, e);
          const upper = 1 - smoothstep(0.62, 0.74, e);
          const body = 0.58 * lower + 0.42 * upper;
          const apron = 0.2 * Math.pow(1 - smoothstep(0.95, 2.0, e), 1.6);
          const k = j * n + i;
          // inside the walls the top is the block's own, not the hillside's
          const base = lerp(heights[k], Math.max(heights[k], foot), lower);
          const teeth = upper * (26 + 60 * nRidge.ridged(x / 150 + q * 5, z / 150 - q * 9, 2, 2.1, 0.5) + 18 * nDetail.fbm(x / 60, z / 60, 2));
          heights[k] = base + ht * (body + apron * (1 - lower)) + teeth;
          const hard = smoothstep(0.03, 0.3, lower);
          if (hard > towerRock[k]) towerRock[k] = hard;
          ease[k] *= 1 - Math.max(hard, smoothstep(2.0, 1.2, e) * 0.6);
          rock[k] = Math.max(rock[k], hard);
        }
      }
    }
  }

  onProgress?.('Siting the village');
  const pisteCover = new Float32Array(n * n);
  const pisteLat = new Float32Array(n * n);
  const pisteClass = new Uint8Array(n * n);
  const pisteSnow = new Float32Array(n * n);
  const pisteWear = new Uint8Array(n * n);
  const pisteSoft = new Uint8Array(n * n);
  const pisteThin = new Uint8Array(n * n);
  const pisteDeep = new Uint8Array(n * n).fill(255);
  const cleared = new Uint8Array(n * n);
  const padCover = new Float32Array(n * n);

  // The valley line as a string of points, each with the way up the main mountain side from it.
  // The village is sited beside one stretch of it, the lake further along.
  interface LinePoint {
    x: number;
    z: number;
    /** unit vector up the mountain side, on the map */
    mx: number;
    mz: number;
    /** whether a village could stand beside this point, and how far it is from where one would like it */
    site: boolean;
    off: number;
  }
  const linePoints: LinePoint[] = [];
  {
    const add = (la: number, lb: number, ma: number, mb: number, site: boolean, off: number): void => {
      const l = Math.hypot(ma, mb) || 1;
      linePoints.push({ x: toX(la, lb), z: toZ(la, lb), mx: toX(ma / l, mb / l), mz: toZ(ma / l, mb / l), site, off });
    };
    if (shape === 'horseshoe') {
      // from the head of the valley out toward its mouth; the village belongs at the head
      for (let d = 0; d <= 2600; d += 60) add(headA, headB + d, d < 240 ? 0 : d % 120 === 0 ? -1 : 1, d < 240 ? -1 : 0, d <= 660, d);
    } else if (ring) {
      // along the ring, either way from the point nearest the middle of the map's low side
      for (let d = -2400; d <= 2400; d += 60) {
        const ang = d / U;
        add(headA + Math.sin(ang) * U, headB + Math.cos(ang) * U, -Math.sin(ang), -Math.cos(ang), Math.abs(d) <= 1300, Math.abs(d));
      }
    } else {
      // along the valley; under the highest top if it can be
      const want = shape === 'twin' ? -700 : clamp(tops[0].a, -1300, 1300);
      const hi = shape === 'twin' ? 500 : 1500;
      for (let la = -2400; la <= 2400; la += 60) add(la, valleyLine(la), 0, -1, la >= -1700 && la <= hi, Math.abs(la - want));
    }
  }
  /** The lowest ground across the valley at a point of its line. */
  const thalweg = (p: LinePoint): { x: number; z: number } => {
    let best = { x: p.x, z: p.z };
    let bestH = Infinity;
    for (let d = -520; d <= 520; d += CELL) {
      const x = p.x + p.mx * d;
      const z = p.z + p.mz * d;
      if (!inside(x, z)) continue;
      const h = sample(x, z);
      if (h < bestH) {
        bestH = h;
        best = { x, z };
      }
    }
    return best;
  };

  // Village: the flattest site on the mountain's side of the valley floor, with a slope behind it:
  // on a wide flat floor every run home would end in a long push.
  let village = { x: 0, y: 0, z: 0, r: 190 };
  let uphill = { x: 0, z: -1 };
  let villageAt = 0;
  if (realMap) {
    // The village stands where it does in the country itself: on the evenest ground close to that spot.
    let bestScore = Infinity;
    for (let dz = -350; dz <= 350; dz += 50) {
      for (let dx = -350; dx <= 350; dx += 50) {
        const x = clamp(realMap.village.x + dx, -HALF + 520, HALF - 520);
        const z = clamp(realMap.village.z + dz, -HALF + 520, HALF - 520);
        const hs: number[] = [];
        for (let a = 0; a < 12; a++) for (const rr of [60, 130, 190]) hs.push(sample(x + Math.cos(a * 0.5236) * rr, z + Math.sin(a * 0.5236) * rr));
        let mean = 0;
        for (const h of hs) mean += h / hs.length;
        let varr = 0;
        for (const h of hs) varr += (h - mean) * (h - mean);
        const score = Math.sqrt(varr / hs.length) + Math.hypot(dx, dz) * 0.02;
        if (score < bestScore) {
          bestScore = score;
          village = { x, y: mean, z, r: 190 };
        }
      }
    }
    flatten(village.x, village.z, 120, 300, village.y, 0.92);
    stampPad(village.x, village.z, 110, 200);
    village.y = sample(village.x, village.z);
    // The way up from the village: the map's own word, or else the way on which the most height
    // is gained over ground a run can lie on (a wall ends a way; a flat or a dip counts against it).
    if (realMap.uphill) {
      const l = Math.hypot(realMap.uphill.x, realMap.uphill.z) || 1;
      uphill = { x: realMap.uphill.x / l, z: realMap.uphill.z / l };
    } else {
      let bestGain = -Infinity;
      for (let a = 0; a < 24; a++) {
        const ux = Math.cos(a * 0.2618);
        const uz = Math.sin(a * 0.2618);
        let gain = 0;
        let h0 = sample(village.x + ux * 150, village.z + uz * 150);
        for (let d = 250; d <= 2000; d += 100) {
          const x = village.x + ux * d;
          const z = village.z + uz * d;
          if (Math.abs(x) > HALF - 300 || Math.abs(z) > HALF - 300) break;
          const h1 = sample(x, z);
          const g = (h1 - h0) / 100;
          if (g > 0.6) break;
          gain += g < 0.04 ? (g - 0.04) * 200 : Math.min(g, 0.4) * 100;
          h0 = h1;
        }
        if (gain > bestGain) {
          bestGain = gain;
          uphill = { x: ux, z: uz };
        }
      }
    }
  } else {
    /**
     * How far the ground behind a site falls short of a pitch that skis keep gliding on, taking the
     * best of three ways up the mountain side. The home meadows ease the pitch near the village, so
     * that is allowed for.
     */
    const runOut = (x: number, z: number, mx: number, mz: number): number => {
      let best = Infinity;
      for (const ang of [-0.6, 0, 0.6]) {
        const ux = mx * Math.cos(ang) - mz * Math.sin(ang);
        const uz = mx * Math.sin(ang) + mz * Math.cos(ang);
        let worst = 0;
        let h0 = sample(x + ux * 200, z + uz * 200);
        for (let d = 400; d <= 1200; d += 200) {
          const h1 = sample(x + ux * d, z + uz * d);
          const eased = ((h1 - h0) / 200) * lerp(0.7, 1, smoothstep(150, 1500, d - 100));
          worst = Math.max(worst, 0.065 - eased);
          h0 = h1;
        }
        best = Math.min(best, worst);
      }
      return best;
    };
    let bestScore = Infinity;
    linePoints.forEach((p, idx) => {
      if (!p.site) return;
      const low = thalweg(p);
      const floor = sample(low.x, low.z);
      // on the floor itself where the valley is narrow, else a little way up the mountain's side of it
      for (let off = 0; off <= 720; off += 60) {
        const x = low.x + p.mx * off;
        const z = low.z + p.mz * off;
        if (Math.abs(x) > HALF - 520 || Math.abs(z) > HALF - 520) continue;
        let mean = 0;
        let cnt = 0;
        const hs: number[] = [];
        for (let a = 0; a < 12; a++) {
          for (const rr of [60, 130, 190]) {
            const h = sample(x + Math.cos(a * 0.5236) * rr, z + Math.sin(a * 0.5236) * rr);
            hs.push(h);
            mean += h;
            cnt++;
          }
        }
        mean /= cnt;
        let varr = 0;
        for (const h of hs) varr += (h - mean) * (h - mean);
        // further up the bank only where the floor is too flat to ski home across, and never high above it
        const score = Math.sqrt(varr / cnt) + p.off * 0.006 + Math.max(0, off - 330) * 0.02 + runOut(x, z, p.mx, p.mz) * 500 + Math.max(0, mean - floor - 25) * 0.25;
        if (score < bestScore) {
          bestScore = score;
          village = { x, y: mean, z, r: 190 };
          uphill = { x: p.mx, z: p.mz };
          villageAt = idx;
        }
      }
    });
    flatten(village.x, village.z, 120, 300, village.y, 0.92);
    // (a valley without a village keeps its meadow: only the road runs through it)
    if (shape !== 'sanctuary') stampPad(village.x, village.z, 110, 200);
    village.y = sample(village.x, village.z);

    // The home meadows: a village sits where the valley side runs out gently. Around it the
    // ground rises at about two thirds of its natural pitch, steepening to the full mountain 1.5 km out.
    const R = 1500;
    const meadow = new Float32Array(n * n);
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const x = i * CELL - HALF;
        const z = j * CELL - HALF;
        const d = Math.hypot(x - village.x, z - village.z);
        if (d >= R) continue;
        const inland = smoothstep(0, 500, Math.min(i, j, n - 1 - i, n - 1 - j) * CELL);
        const k = j * n + i;
        const g = lerp(1, lerp(0.7, 1, smoothstep(0.1 * R, R, d)), inland);
        heights[k] = village.y + (heights[k] - village.y) * g;
        meadow[k] = (1 - smoothstep(0.45 * R, 0.95 * R, d)) * inland * (1 - padCover[k]);
      }
    }
    blendSmooth(heights, n, 6, meadow, 0.8);
    village.y = sample(village.x, village.z);
  }

  // Lake: on the valley floor, a good walk along the valley from the village.
  // (the fells stand over a long lake, twice the size of a mountain tarn)
  const lakeScale = shape === 'fells' ? 1.9 : 1;
  const lake = { x: 0, z: 0, level: 0, rx: 330 * lakeScale, rz: 190 * lakeScale };
  if (real) {
    // (no water is made on measured ground: the lake is of no size and lies far under the map)
    lake.x = village.x;
    lake.z = village.z;
    lake.level = -1000;
    lake.rx = 0;
    lake.rz = 0;
  } else {
    // the further of the two ways along the line that stays well inside the map
    let pick = linePoints[villageAt];
    let bestFit = -Infinity;
    for (const p of linePoints) {
      const low = thalweg(p);
      const edge = HALF - Math.max(Math.abs(low.x), Math.abs(low.z));
      const d = Math.hypot(low.x - village.x, low.z - village.z);
      if (edge < 640 * lakeScale || d < 800 + 450 * (lakeScale - 1)) continue;
      // about 1,250 m away is right; nearer or further is worse, and so is the very edge of the map
      const fit = -Math.abs(d - 1250 - 500 * (lakeScale - 1)) - Math.max(0, 900 * lakeScale - edge) * 0.5;
      if (fit > bestFit) {
        bestFit = fit;
        pick = p;
      }
    }
    const low = thalweg(pick);
    lake.x = low.x;
    lake.z = low.z;
    // long the way the valley runs: across the way up the mountain side
    if (Math.abs(pick.mx) > Math.abs(pick.mz)) {
      lake.rx = 190 * lakeScale;
      lake.rz = 330 * lakeScale;
    }
    lake.level = sample(lake.x, lake.z) + 2.5;
    const rO = 560 * lakeScale;
    const i0 = Math.max(0, Math.floor((lake.x - rO + HALF) / CELL));
    const i1 = Math.min(n - 1, Math.ceil((lake.x + rO + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((lake.z - rO + HALF) / CELL));
    const j1 = Math.min(n - 1, Math.ceil((lake.z + rO + HALF) / CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = i * CELL - HALF;
        const z = j * CELL - HALF;
        const wob = 1 + 0.22 * nMisc.fbm(x / 210 + 40, z / 210, 2);
        const e = Math.hypot((x - lake.x) / (lake.rx * wob), (z - lake.z) / (lake.rz * wob));
        const k = j * n + i;
        // basin inside, gentle flat shore just outside
        const basin = 1 - smoothstep(0.55, 1.0, e);
        const shore = 1 - smoothstep(1.0, 1.7, e);
        const shoreH = lake.level + 1.2 + (e - 1) * 9;
        if (shore > 0) {
          heights[k] = lerp(heights[k], Math.min(heights[k], shoreH), shore);
          // where the valley floor falls away, a low bank holds the water in
          if (e >= 1 && heights[k] < lake.level + 1) heights[k] = lerp(heights[k], lake.level + 1, shore);
        }
        if (basin > 0) heights[k] = lerp(heights[k], lake.level - 7, basin);
        else if (e < 1.0) heights[k] = Math.min(heights[k], lake.level - 0.4);
      }
    }
  }

  // The village on the mountain: on the knoll at the top of the main side, with the valley at its feet.
  let hamlet: World['hamlet'] = null;
  const road: number[] = [];
  if (shape === 'sanctuary') {
    const kx = toX(tops[0].a, tops[0].b);
    const kz = toZ(tops[0].a, tops[0].b);
    let hx = kx;
    let hz = kz;
    let hy = -Infinity;
    for (let dz = -420; dz <= 420; dz += CELL) {
      for (let dx = -420; dx <= 420; dx += CELL) {
        if (dx * dx + dz * dz > 420 * 420) continue;
        const h = sample(kx + dx, kz + dz);
        if (h > hy) {
          hy = h;
          hx = kx + dx;
          hz = kz + dz;
        }
      }
    }
    // a little to the valley side of the very top, where the houses look out over it
    hx -= uphill.x * 40;
    hz -= uphill.z * 40;
    const level = sample(hx, hz) - 9;
    flatten(hx, hz, 95, 230, level, 0.94);
    stampPad(hx, hz, 90, 170);
    hamlet = { x: hx, y: sample(hx, hz), z: hz, r: 150 };
    // below the houses, toward the valley, a level shoulder: room for a top station and the start of the runs
    {
      const sx = hx - uphill.x * 250;
      const sz = hz - uphill.z * 250;
      const sy = Math.min(sample(sx, sz) + 14, hamlet.y - 10);
      flatten(sx, sz, 60, 240, sy, 0.8);
    }

  }

  // The valley road: along the valley on the mountain's side of the stream and round the lake.
  // Where the village stands on the mountain it passes the meadow where a car park would naturally
  // stand; where the village is in the valley it passes below the houses, clear of them.
  // (measured ground has no road yet: the roads of the country itself are not in the map file)
  if (!real) {
    const pts: { x: number; z: number }[] = [];
    const al = { x: -uphill.z, z: uphill.x };
    /** how far below the middle of the village the road keeps: beyond the last of the houses */
    const CLEAR = 250;
    for (const p of linePoints) {
      // (a valley that ends in a horseshoe has its line drawn from the head, with walls on both sides: the road keeps to the floor)
      if (shape === 'horseshoe' && p.off <= linePoints[villageAt].off) continue;
      const low = thalweg(p);
      const side = shape === 'horseshoe' ? 0 : 55;
      let x = low.x + p.mx * side;
      let z = low.z + p.mz * side;
      if (shape === 'horseshoe') {
        // it comes up the valley and ends at the first houses
        if (Math.hypot(x - village.x, z - village.z) < CLEAR + 15) continue;
      } else if (shape === 'sanctuary') {
        // past the meadow by its valley edge
        const dv = Math.hypot(x - village.x, z - village.z);
        const w = 1 - smoothstep(260, 800, dv);
        x = lerp(x, x + (village.x - uphill.x * 95 - x) * 1, w * 0.85);
        z = lerp(z, z + (village.z - uphill.z * 95 - z) * 1, w * 0.85);
      } else {
        // below the village: never through the houses, nor round them on the mountain's side
        const a = (x - village.x) * al.x + (z - village.z) * al.z;
        const u = (x - village.x) * uphill.x + (z - village.z) * uphill.z;
        if (Math.abs(a) < CLEAR + 160) {
          // (eased in from either side, so that it swings out rather than steps)
          const keep = Math.abs(a) < CLEAR ? -Math.sqrt(CLEAR * CLEAR - a * a) - 4 : lerp(-4, Math.max(u, -4), smoothstep(CLEAR, CLEAR + 160, Math.abs(a)));
          const nu = Math.min(u, keep);
          x = village.x + al.x * a + uphill.x * nu;
          z = village.z + al.z * a + uphill.z * nu;
        }
      }
      // round the lake, on the mountain's side
      for (let tries = 0; tries < 40; tries++) {
        const e = Math.hypot((x - lake.x) / (lake.rx * 1.45), (z - lake.z) / (lake.rz * 1.45));
        if (e >= 1) break;
        x += p.mx * 16;
        z += p.mz * 16;
      }
      if (Math.abs(x) > HALF - 16 || Math.abs(z) > HALF - 16) continue;
      pts.push({ x, z });
    }
    // smoothed, so that it swings rather than jerks
    for (let pass = 0; pass < (shape === 'sanctuary' ? 3 : 6); pass++) {
      for (let q = 1; q < pts.length - 1; q++) {
        pts[q] = { x: (pts[q - 1].x + 2 * pts[q].x + pts[q + 1].x) / 4, z: (pts[q - 1].z + 2 * pts[q].z + pts[q + 1].z) / 4 };
      }
    }
    const flat: number[] = [];
    for (const p of pts) flat.push(p.x, p.z);
    // a point every 6 m, so that it lies on the ground and bends smoothly
    const laid = flat.length >= 8 ? resample(splineThrough(flat, 2), 6) : [];
    if (shape === 'sanctuary') road.push(...laid);
    else if (laid.length >= 8) {
      // The line is only a guess at where a road could go. From the village outward, each way, it
      // is kept for as long as a road could really lie there: not climbing a wall, not hung on a
      // steep side, not kinked. Where that ends, the road ends (it goes on out of the valley by a
      // way the map does not show).
      const m = laid.length / 2;
      let near = 0;
      let nd = Infinity;
      for (let q = 0; q < m; q++) {
        const d = Math.hypot(laid[q * 2] - village.x, laid[q * 2 + 1] - village.z);
        if (d < nd) {
          nd = d;
          near = q;
        }
      }
      const fit = (q: number): boolean => {
        const a = Math.max(0, q - 3);
        const b = Math.min(m - 1, q + 3);
        if (b - a < 2) return true;
        const dx = laid[b * 2] - laid[a * 2];
        const dz = laid[b * 2 + 1] - laid[a * 2 + 1];
        const len = Math.hypot(dx, dz) || 1;
        // (a kink: the six steps either side of here cover much less ground than their length)
        if (len < (b - a) * 6 * 0.8) return false;
        if (Math.abs(sample(laid[b * 2], laid[b * 2 + 1]) - sample(laid[a * 2], laid[a * 2 + 1])) / len > 0.2) return false;
        const nx = -dz / len;
        const nz = dx / len;
        const x = laid[q * 2];
        const z = laid[q * 2 + 1];
        if (!inside(x + nx * 12, z + nz * 12) || !inside(x - nx * 12, z - nz * 12)) return false;
        return Math.abs(sample(x + nx * 8, z + nz * 8) - sample(x - nx * 8, z - nz * 8)) / 16 <= 0.45;
      };
      let from = near;
      let to = near;
      // (a short bad stretch is a cutting or an embankment: up to sixty metres of it is passed over)
      const GAP = 10;
      const reach = (step: number): number => {
        let q = near;
        let good = near;
        let bad = 0;
        while (q + step >= 0 && q + step < m && bad <= GAP) {
          q += step;
          if (fit(q)) {
            good = q;
            bad = 0;
          } else bad++;
        }
        return good;
      };
      from = reach(-1);
      to = reach(1);
      // (a stub of a road is none: at least a quarter of an hour's walk of it)
      if ((to - from) * 6 >= 700) for (let q = from; q <= to; q++) road.push(laid[q * 2], laid[q * 2 + 1]);
    }
  }

  // Summit and range of heights
  let minH = Infinity;
  let maxH = -Infinity;
  let summit = { x: 0, y: 0, z: 0 };
  const margin = 40;
  for (let j = margin; j < n - margin; j++) {
    for (let i = margin; i < n - margin; i++) {
      const h = heights[j * n + i];
      if (h < minH) minH = h;
      if (h > maxH) {
        maxH = h;
        summit = { x: i * CELL - HALF, y: h, z: j * CELL - HALF };
      }
    }
  }

  onProgress?.('Laying out runs');
  // Runs are least-cost routes with a preferred gradient, like a piste designer would trace.
  const along = { x: -uphill.z, z: uphill.x };
  const baseTarget = { x: village.x + uphill.x * 150 + along.x * 70, z: village.z + uphill.z * 150 + along.z * 70 };
  // The old way down from the village on the mountain: one line from the shoulder below the houses
  // to the valley meadow is eased where it is too steep, so that there is a way home that most
  // people can ski. The rest of the mountain is left as it came.
  if (hamlet) {
    const from = { x: hamlet.x - uphill.x * 250, z: hamlet.z - uphill.z * 250 };
    const way = smoothPath(extractRoute(routeField(heights, n, CELL, baseTarget, 0.165, null, 70, 0.205), from), 6);
    const m = way.length / 2;
    if (m > 20) {
      const CAP = 0.19;
      const hs = new Float32Array(m);
      for (let q = 0; q < m; q++) hs[q] = sample(way[q * 2], way[q * 2 + 1]);
      // never dropping faster than the cap, reckoned from the top and from the bottom
      const down = new Float32Array(m);
      const upw = new Float32Array(m);
      down[0] = hs[0];
      for (let q = 1; q < m; q++) down[q] = clamp(hs[q], down[q - 1] - CAP * 6, down[q - 1] - 0.02 * 6);
      upw[m - 1] = hs[m - 1];
      for (let q = m - 2; q >= 0; q--) upw[q] = Math.min(Math.max(hs[q], upw[q + 1] + 0.02 * 6), upw[q + 1] + CAP * 6);
      const bestD = new Float32Array(n * n).fill(1e9);
      const want = new Float32Array(n * n);
      for (let q = 0; q < m; q++) {
        // no more than a cutting or a bank of some twenty metres
        const target = hs[q] + clamp(Math.min(down[q], upw[q]) - hs[q], -22, 22);
        const cx = way[q * 2];
        const cz = way[q * 2 + 1];
        const i0 = Math.max(1, Math.floor((cx - 112 + HALF) / CELL));
        const i1 = Math.min(n - 2, Math.ceil((cx + 112 + HALF) / CELL));
        const j0 = Math.max(1, Math.floor((cz - 112 + HALF) / CELL));
        const j1 = Math.min(n - 2, Math.ceil((cz + 112 + HALF) / CELL));
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const d = Math.hypot(i * CELL - HALF - cx, j * CELL - HALF - cz);
            const k = j * n + i;
            if (d < bestD[k]) {
              bestD[k] = d;
              want[k] = target;
            }
          }
        }
      }
      for (let k = 0; k < n * n; k++) {
        if (bestD[k] >= 112 || padCover[k] > 0.3) continue;
        heights[k] = lerp(heights[k], want[k], (1 - smoothstep(42, 112, bestD[k])) * 0.9);
      }
    }
  }
  /** Metres of a route too flat to glide down, on the ground as it lies. */
  const flatOn = (route: number[]): number => {
    const p = smoothPath(route, 6);
    const span = 8;
    let flat = 0;
    for (let q = 0; q + span < p.length / 2; q += span) {
      const drop = sample(p[q * 2], p[q * 2 + 1]) - sample(p[(q + span) * 2], p[(q + span) * 2 + 1]);
      if (drop / (span * 6) < 0.035) flat += span * 6;
    }
    return flat;
  };
  // The routes are only suggestions: the resort lays them on the mountain as it is, like any run
  // the player draws. Nothing is graded here.
  const control = (route: number[]): number[] => {
    const flat = smoothPath(route, 6);
    const out: number[] = [];
    const every = 16; // a control point about every 100 m
    for (let p = 0; p < flat.length / 2; p += every) out.push(flat[p * 2], flat[p * 2 + 1]);
    const lx = flat[flat.length - 2];
    const lz = flat[flat.length - 1];
    if (Math.hypot(out[out.length - 2] - lx, out[out.length - 1] - lz) > 40) out.push(lx, lz);
    else {
      out[out.length - 2] = lx;
      out[out.length - 1] = lz;
    }
    return out;
  };
  /**
   * What a run through these control points would be graded at, on the ground as it lies: its
   * pitch down the line or its tilt across it, whichever is more, held for 85 m. The line and
   * the measure are the resort's own, so a route that measures blue here is laid as a blue run.
   */
  const pitchOn = (points: number[], width: number): number => {
    const line = resample(splineThrough(points, 2), 6);
    const cnt = line.length / 2;
    const steep = new Float32Array(cnt);
    const reach = width * 0.3;
    const e = 20;
    for (let i = 0; i < cnt; i++) {
      const a2 = Math.max(0, i - 2);
      const b2 = Math.min(cnt - 1, i + 2);
      let tx = line[b2 * 2] - line[a2 * 2];
      let tz = line[b2 * 2 + 1] - line[a2 * 2 + 1];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      let gx = 0;
      let gz = 0;
      for (const o of [-reach, 0, reach]) {
        const sx = line[i * 2] - tz * o;
        const sz = line[i * 2 + 1] + tx * o;
        gx += (sample(sx + e, sz) - sample(sx - e, sz)) / (2 * e);
        gz += (sample(sx, sz + e) - sample(sx, sz - e)) / (2 * e);
      }
      const a3 = Math.max(0, i - 3);
      const b3 = Math.min(cnt - 1, i + 3);
      const down = (sample(line[a3 * 2], line[a3 * 2 + 1]) - sample(line[b3 * 2], line[b3 * 2 + 1])) / Math.max(1, (b3 - a3) * 6);
      steep[i] = Math.max(0, down, Math.abs((gx * -tz + gz * tx) / 3));
    }
    return gradingPitch(steep, 0, cnt);
  };
  /** The first lift's top station and the two runs home from it, for a given dislike of flat ground. */
  const layout = (flatPen: number) => {
    const fieldBlue = routeField(heights, n, CELL, baseTarget, 0.165, null, flatPen, 0.205);

    /**
     * Gentle shoulders within a band of the mountain's height from which an easy run reaches the
     * village on ground that is easy as it lies: the best of each 200 m square, best first.
     */
    const shoulders = (relLo: number, relHi: number, minDist: number, maxDist: number, routeWeight: number) => {
      const best = new Map<number, { x: number; y: number; z: number; score: number }>();
      // of the climb that can be skied: the summit wall above it does not count
      const relief = Math.min(maxH - village.y, 1350);
      for (let j = 60; j < n - 60; j += 3) {
        for (let i = 60; i < n - 60; i += 3) {
          const x = i * CELL - HALF;
          const z = j * CELL - HALF;
          const h = heights[j * n + i];
          const rel = (h - village.y) / relief;
          if (rel < relLo || rel > relHi) continue;
          const flatDist = Math.hypot(x - baseTarget.x, z - baseTarget.z);
          if (flatDist < minDist || flatDist > maxDist) continue;
          const sl = slopeAt(x, z);
          if (sl > 0.3 || towerRock[j * n + i] > 0.2) continue;
          // 1.0 = the run can follow a clean line; higher means forced steeps or detours
          const overhead = routeCost(fieldBlue, x, z) / flatDist;
          // not far to either side of the way up from the village
          const aside = Math.abs((x - village.x) * along.x + (z - village.z) * along.z);
          const score = rel * 1000 - aside * 0.12 - sl * 300 - overhead * routeWeight;
          const key = Math.floor((x + HALF) / 200) * 64 + Math.floor((z + HALF) / 200);
          const had = best.get(key);
          if (!had || score > had.score) best.set(key, { x, y: sample(x, z), z, score });
        }
      }
      const list = [...best.values()].sort((a, b) => b.score - a.score);
      if (!list.length) list.push({ x: summit.x, y: summit.y, z: summit.z, score: 0 });
      return list;
    };
    // High on the mountain: the obvious place for a top station one day. Nothing is built there.
    const topStation = shoulders(0.48, 0.72, 1500, 1e9, 110)[0];
    // Lower down, where the ground is gentle: the first lift ends here. The way home from it has
    // to be one most visitors can ski, so each shoulder is judged by the run that would be laid
    // from it: a lower station with a blue run home beats a higher one with a red.
    const blueFrom = (c: { x: number; z: number }) => extractRoute(fieldBlue, { x: c.x - along.x * 30 - uphill.x * 30, z: c.z - along.z * 30 - uphill.z * 30 });
    let midStation = { x: summit.x, y: summit.y, z: summit.z };
    let routeBlue: number[] = [];
    let pitchBlue = 1;
    let bestFit = -Infinity;
    for (const c of shoulders(0.2, 0.42, 800, 2900, 260)) {
      const route = blueFrom(c);
      if (route.length < 8) continue;
      const pitch = pitchOn(control(route), 58);
      const fit = c.score - Math.max(0, pitch - 0.215) * 6000 - flatOn(route) * 0.4;
      if (fit > bestFit) {
        bestFit = fit;
        midStation = { x: c.x, y: c.y, z: c.z };
        routeBlue = route;
        pitchBlue = pitch;
      }
    }
    const fieldRed = routeField(heights, n, CELL, baseTarget, 0.33, routeBlue, flatPen, 0.37);
    const routeRed = extractRoute(fieldRed, { x: midStation.x + along.x * 40 - uphill.x * 40, z: midStation.z + along.z * 40 - uphill.z * 40 });
    return { topStation, midStation, routeBlue, routeRed, pitchBlue, flat: flatOn(routeBlue) + flatOn(routeRed) };
  };
  let laid = layout(70);
  // Where the way home crosses a long flat, look again for a line that keeps its pitch, even if it is a longer one.
  if (laid.flat > 150) {
    const steady = layout(220);
    if (steady.flat < laid.flat * 0.5 && steady.pitchBlue < Math.max(0.24, laid.pitchBlue + 0.01)) laid = steady;
  }
  const { topStation, midStation, routeBlue, routeRed } = laid;
  const starter: StarterPlan = {
    liftBase: { x: village.x + uphill.x * 120 + along.x * 20, z: village.z + uphill.z * 120 + along.z * 20 },
    liftTop: { x: midStation.x, z: midStation.z },
    runs: [
      { name: 'Direttissima', width: 52, points: control(routeRed) },
      { name: 'Panorama', width: 58, points: control(routeBlue) },
    ],
  };

  return {
    seed,
    shape,
    uphill,
    size: (n - 1) * CELL,
    grid: n,
    cell: CELL,
    heights,
    minH,
    maxH,
    summit,
    village,
    arrival: shape === 'sanctuary' ? 'carpark' : 'village',
    hamlet,
    road,
    treeline,
    rockTones,
    lake,
    topStation,
    starter,
    baseHeights: heights.slice(),
    pisteCover,
    pisteLat,
    pisteClass,
    pisteSnow,
    pisteWear,
    pisteSoft,
    pisteThin,
    pisteDeep,
    cleared,
    padCover,
    paved: new Float32Array(n * n),
    easy: ease,
    obstacles: [],
    houses: [],
    lanes: null,
    yards: null,
    heightAt,
    slopeAt,
    normalAt,
    regional,
  };
}
