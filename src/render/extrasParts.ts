import { mulberry32 } from '../core/rng';
import { ExtraId } from '../sim/extras';
import { BUILDING_TYPES, BuildingKind, terraceSeats } from '../sim/resort';
import { BEAM, FRAME, GLASS, ROOF, SNOW, STONE, TIMBER, addChalet } from './buildings';
import { BENCH, CANVAS, DECK, S, STEEL } from './lodgeParts';
import { CONCRETE, DARK, LAMP, WATER, at, bollard, bulbs, ellipse, wallAlong } from './lodgeModels';
import { MeshBuilder, RGB, SURF, V3, rgb, scaleRgb } from './meshBuilder';

/**
 * What the owner adds to a building that already stands: each a piece set against the house it
 * belongs to, in the same units as the house's own model (front towards +z). The bigger terrace
 * and the panels on the roof are drawn by the house's own model; the rest is here.
 */

const LIT = scaleRgb(GLASS, 1.35);

/** A glazed porch along the right-hand wall of a house: benches behind glass under a glass roof. */
function porch(b: MeshBuilder, x0: number, x1: number, z0: number, z1: number): void {
  const yIn = 3.05;
  const yOut = 2.5;
  b.surf = SURF.stone;
  b.box([x0, -2.5, z0 - 0.08], [x1 + 0.08, 0.4, z1 + 0.08], STONE, scaleRgb(DECK, 0.9), 0.3);
  // a low wall of boards, posts on it, the plate they carry
  b.surf = SURF.planks;
  b.box([x1 - 0.1, 0.4, z0], [x1, 0.98, z1], scaleRgb(TIMBER[2], 0.9));
  for (const z of [z0, z1 - 0.1]) b.box([x0, 0.4, z], [x1, 0.98, z + 0.1], scaleRgb(TIMBER[2], 0.9));
  b.surf = SURF.plain;
  const n = Math.max(2, Math.round((z1 - z0) / 1.7));
  for (let k = 0; k <= n; k++) {
    const z = z0 + ((z1 - z0) * k) / n;
    b.box([x1 - 0.11, 0.98, z - 0.06], [x1 + 0.01, yOut, z + 0.06], BEAM);
  }
  b.box([x1 - 0.13, yOut - 0.14, z0 - 0.05], [x1 + 0.03, yOut, z1 + 0.05], BEAM);
  // the glass: the long wall, both ends, the roof
  b.surf = SURF.glass;
  b.quad([x1 - 0.05, 0.98, z0], [x1 - 0.05, 0.98, z1], [x1 - 0.05, yOut - 0.14, z1], [x1 - 0.05, yOut - 0.14, z0], LIT, [1, 0, 0], 0, 0.55);
  for (const s of [-1, 1]) {
    const z = s > 0 ? z1 - 0.05 : z0 + 0.05;
    b.quad([x0, 0.98, z], [x1, 0.98, z], [x1, yOut, z], [x0, yIn, z], LIT, [0, 0, s], 0, 0.55);
  }
  b.quad([x0, yIn, z0 - 0.2], [x0, yIn, z1 + 0.2], [x1 + 0.3, yOut - 0.05, z1 + 0.2], [x1 + 0.3, yOut - 0.05, z0 - 0.2], scaleRgb(GLASS, 1.7), [0.2, 1, 0], 0.2, 0.2);
  b.surf = SURF.plain;
  for (let k = 0; k <= n; k++) {
    const z = z0 + ((z1 - z0) * k) / n;
    b.beam([x0, yIn + 0.04, z], [x1 + 0.3, yOut, z], 0.045, FRAME);
  }
  b.box([x0 - 0.02, yIn - 0.05, z0 - 0.2], [x0 + 0.1, yIn + 0.12, z1 + 0.2], BEAM);
  // tables and benches inside, and a lamp over each
  const xm = (x0 + x1) / 2;
  const tables = Math.max(1, Math.round((z1 - z0) / 2.6));
  for (let k = 0; k < tables; k++) {
    const z = z0 + ((z1 - z0) * (k + 0.5)) / tables;
    b.surf = SURF.boards;
    b.box([xm - 0.42, 1.14, z - 0.75], [xm + 0.42, 1.2, z + 0.75], scaleRgb(BENCH, 0.85), scaleRgb(BENCH, 1.08));
    b.box([xm - 0.06, 0.4, z - 0.5], [xm + 0.06, 1.14, z + 0.5], scaleRgb(BENCH, 0.7));
    for (const s of [-1, 1]) b.box([xm + s * 0.85 - 0.18, 0.4, z - 0.7], [xm + s * 0.85 + 0.18, 0.9, z + 0.7], scaleRgb(BENCH, 0.8), BENCH);
    b.surf = SURF.plain;
    b.box([xm - 0.12, 2.25, z - 0.12], [xm + 0.12, 2.4, z + 0.12], LAMP, LAMP, 0, 1);
  }
  b.surf = SURF.plain;
}

/** An umbrella bar: a round counter on its own deck under a great canopy of two colours. */
function umbrellaBar(b: MeshBuilder, x: number, z: number, col: RGB): void {
  const pale = rgb('#f0ead8');
  b.surf = SURF.boards;
  b.cylinder(x, z, -1.6, 0.1, 2.9, 2.9, 10, scaleRgb(DECK, 0.75), true, 0.4);
  b.surf = SURF.planks;
  wallAlong(b, ellipse(x, z, 1.3, 1.3, 8), 0.36, 0.1, 1.2, TIMBER[2], scaleRgb(BENCH, 1.1), 0.1);
  b.surf = SURF.boards;
  b.cylinder(x, z, 0.1, 1.35, 0.5, 0.5, 8, TIMBER[0]);
  b.surf = SURF.plain;
  b.forceGlow = 0.9;
  b.cylinder(x, z, 1.35, 2.05, 0.44, 0.44, 8, rgb('#ffe2b0'), true);
  b.forceGlow = null;
  b.surf = SURF.steel;
  b.cylinder(x, z, 2.05, 4.7, 0.1, 0.08, 6, STEEL);
  const n = 10;
  const r = 3.15;
  const yRim = 2.8;
  const yTop = 4.45;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2;
    const a1 = ((k + 1) / n) * Math.PI * 2;
    const p: V3 = [x + Math.cos(a0) * r, yRim, z + Math.sin(a0) * r];
    const q: V3 = [x + Math.cos(a1) * r, yRim, z + Math.sin(a1) * r];
    const c = k % 2 ? pale : col;
    const out: V3 = [p[0] + q[0] - 2 * x, 2, p[2] + q[2] - 2 * z];
    b.surf = SURF.paint;
    b.tri(p, q, [x, yTop, z], c, c, scaleRgb(c, 1.1), out, 0.12, 0.12, 0.55);
    b.tri(p, q, [x, yTop - 0.12, z], scaleRgb(c, 0.6), scaleRgb(c, 0.6), scaleRgb(c, 0.7), [-out[0], -2, -out[2]]);
    b.quad([p[0], yRim - 0.34, p[2]], [q[0], yRim - 0.34, q[2]], q, p, scaleRgb(c, 0.88), [out[0], 0, out[2]]);
    b.surf = SURF.steel;
    b.beam([x, yTop - 0.5, z], [x + (p[0] - x) * 0.98, yRim - 0.05, z + (p[2] - z) * 0.98], 0.028, STEEL);
  }
  b.surf = SURF.paint;
  b.cylinder(x, z, yTop, yTop + 0.4, 0.16, 0.03, 6, col, true);
  // heaters under the rim, stools at the counter
  b.surf = SURF.plain;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.6;
    b.box([x + Math.cos(a) * 2.0 - 0.26, 2.62, z + Math.sin(a) * 2.0 - 0.09], [x + Math.cos(a) * 2.0 + 0.26, 2.72, z + Math.sin(a) * 2.0 + 0.09], rgb('#ff8a3a'), DARK, 0, 1);
  }
  b.surf = SURF.steel;
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + 0.2;
    const sx = x + Math.cos(a) * 2.15;
    const sz = z + Math.sin(a) * 2.15;
    b.cylinder(sx, sz, 0.1, 0.8, 0.04, 0.04, 5, DARK);
    b.cylinder(sx, sz, 0.8, 0.88, 0.2, 0.2, 7, scaleRgb(BENCH, 0.9), true);
  }
  b.surf = SURF.plain;
}

/** A spa wing: a low hall of timber and glass, and a warm pool out in the open beside it, lit under the water. */
function spaWing(b: MeshBuilder, hall: [number, number, number, number], pool: [number, number, number, number], glass: ('x-' | 'x+' | 'z+' | 'z-')[]): void {
  const [x0, x1, z0, z1] = hall;
  const timber = TIMBER[1];
  b.surf = SURF.stone;
  b.box([x0 - 0.1, -2.5, z0 - 0.1], [x1 + 0.1, 0.75, z1 + 0.1], STONE, STONE, 0.6);
  b.surf = SURF.boards;
  b.box([x0, 0.75, z0], [x1, 3.15, z1], timber, scaleRgb(timber, 0.8));
  // glass from knee to eave on the sides that look out, between white frames
  for (const side of glass) {
    const alongX = side === 'z+' || side === 'z-';
    const a0 = (alongX ? x0 : z0) + 0.3;
    const a1 = (alongX ? x1 : z1) - 0.3;
    const sgn = side === 'x+' || side === 'z+' ? 1 : -1;
    const w = (alongX ? (sgn > 0 ? z1 : z0) : sgn > 0 ? x1 : x0) + sgn * 0.03;
    const pt = (a: number, y: number): V3 => (alongX ? [a, y, w] : [w, y, a]);
    b.surf = SURF.glass;
    b.quad(pt(a0, 1.0), pt(a1, 1.0), pt(a1, 2.9), pt(a0, 2.9), LIT, alongX ? [0, 0, sgn] : [sgn, 0, 0], 0, 0.6);
    b.surf = SURF.plain;
    const n = Math.max(2, Math.round((a1 - a0) / 1.25));
    for (let k = 0; k <= n; k++) {
      const a = a0 + ((a1 - a0) * k) / n;
      const p = pt(a, 1.0);
      const off = sgn * 0.04;
      if (alongX) b.box([p[0] - 0.05, 1.0, w - 0.03 + off], [p[0] + 0.05, 2.9, w + 0.03 + off], FRAME);
      else b.box([w - 0.03 + off, 1.0, p[2] - 0.05], [w + 0.03 + off, 2.9, p[2] + 0.05], FRAME);
    }
  }
  b.surf = SURF.roof;
  b.box([x0 - 0.4, 3.15, z0 - 0.4], [x1 + 0.4, 3.4, z1 + 0.4], scaleRgb(ROOF[2], 0.8), ROOF[2]);
  b.forceSnow = 2;
  b.box([x0 - 0.3, 3.4, z0 - 0.3], [x1 + 0.3, 3.84, z1 + 0.3], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  b.surf = SURF.steel;
  b.cylinder(x1 - 0.9, z0 + 0.9, 3.4, 4.7, 0.2, 0.2, 6, STEEL, true, 0.6);
  // the pool: a rim of pale stone, the water lit from below, loungers, low lights at the corners
  const [px0, px1, pz0, pz1] = pool;
  b.surf = SURF.stone;
  b.box([px0 - 0.9, -2.2, pz0 - 0.7], [px1 + 0.9, 0.38, pz1 + 0.7], scaleRgb(STONE, 0.95), rgb('#cfc8ba'), 0.6);
  b.surf = SURF.water;
  b.quad([px0, 0.44, pz0], [px0, 0.44, pz1], [px1, 0.44, pz1], [px1, 0.44, pz0], scaleRgb(WATER, 1.12), [0, 1, 0], 0, 0.3);
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    const hx = (px0 + px1) / 2 + s * 0.3;
    b.beam([hx, 0.38, pz1 - 0.1], [hx, 1.2, pz1 + 0.15], 0.025, rgb('#d9dde0'));
    b.beam([hx, 1.2, pz1 + 0.15], [hx, 0.38, pz1 + 0.5], 0.025, rgb('#d9dde0'));
  }
  b.surf = SURF.paint;
  const towel = [CANVAS[0], CANVAS[3]];
  for (let k = 0; k < 2; k++) {
    const lx = px1 + 0.15;
    const lz = pz0 + 0.2 + k * 1.2;
    b.box([lx, 0.38, lz], [lx + 0.62, 0.62, lz + 0.85], rgb('#f1ece2'), towel[k]);
    b.box([lx, 0.62, lz], [lx + 0.62, 1.0, lz + 0.12], rgb('#f1ece2'));
  }
  for (const [bx, bz] of [[px0 - 0.6, pz0 - 0.4], [px0 - 0.6, pz1 + 0.4], [px1 + 0.6, pz1 + 0.4]] as [number, number][]) bollard(b, bx, bz, 0.38);
  b.surf = SURF.plain;
}

/** The way down to a garage under the hotel: a concrete mouth, a barrier, a blue sign. Its mouth faces +z. */
function garageMouth(b: MeshBuilder, x0: number, x1: number, z0: number, z1: number): void {
  const h = 2.9;
  b.surf = SURF.concrete;
  b.box([x0, -2.5, z0], [x0 + 0.32, h, z1], CONCRETE);
  b.box([x1 - 0.32, -2.5, z0], [x1, h, z1], CONCRETE);
  b.box([x0, -2.5, z0], [x1, h, z0 + 0.32], CONCRETE);
  b.box([x0 - 0.15, h, z0 - 0.15], [x1 + 0.15, h + 0.28, z1 + 0.3], scaleRgb(CONCRETE, 0.9), CONCRETE);
  b.forceSnow = 2;
  b.surf = SURF.plain;
  b.box([x0 - 0.05, h + 0.28, z0 - 0.05], [x1 + 0.05, h + 0.7, z1 + 0.2], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  // the dark of the way down, a strip of light under the lintel, the paved way in
  b.quad([x0 + 0.32, 0, z1 - 0.6], [x1 - 0.32, 0, z1 - 0.6], [x1 - 0.32, h, z1 - 0.6], [x0 + 0.32, h, z1 - 0.6], rgb('#14171a'), [0, 0, 1]);
  b.box([x0 + 0.6, h - 0.32, z1 - 0.55], [x1 - 0.6, h - 0.22, z1 - 0.45], LAMP, LAMP, 0, 0.9);
  b.surf = SURF.concrete;
  b.box([x0 + 0.32, -1, z1 - 0.6], [x1 - 0.32, 0.04, z1 + 2.4], rgb('#4a4d50'), rgb('#55585b'), 0.5);
  // the barrier: a post and an arm in red and white
  b.surf = SURF.paint;
  const bx = x0 + 0.62;
  b.box([bx - 0.14, 0.04, z1 + 0.5], [bx + 0.14, 1.15, z1 + 0.78], rgb('#e8b92e'));
  const len = x1 - x0 - 1.2;
  for (let k = 0; k < 6; k++) b.box([bx + (len * k) / 6, 0.95, z1 + 0.6], [bx + (len * (k + 1)) / 6, 1.07, z1 + 0.68], k % 2 ? rgb('#f4f1ea') : rgb('#c8402f'));
  // the sign: a white letter on blue, on a pole
  const sx = x1 + 0.5;
  const sz = z1 + 0.4;
  b.surf = SURF.steel;
  b.cylinder(sx, sz, -0.5, 2.3, 0.05, 0.05, 5, rgb('#d9dde0'));
  b.surf = SURF.paint;
  b.box([sx - 0.42, 2.3, sz - 0.04], [sx + 0.42, 3.14, sz + 0.04], rgb('#1f5fae'));
  const w = rgb('#f4f7fa');
  b.box([sx - 0.2, 2.42, sz + 0.04], [sx - 0.08, 3.02, sz + 0.06], w, w, 0, 0.5);
  b.box([sx - 0.2, 2.9, sz + 0.04], [sx + 0.2, 3.02, sz + 0.06], w, w, 0, 0.5);
  b.box([sx - 0.2, 2.66, sz + 0.04], [sx + 0.2, 2.78, sz + 0.06], w, w, 0, 0.5);
  b.box([sx + 0.08, 2.66, sz + 0.04], [sx + 0.2, 3.02, sz + 0.06], w, w, 0, 0.5);
  b.surf = SURF.plain;
}

/** Conference rooms: a pavilion of glass between timber posts under a flat roof with a lantern. `open`: the sides that are glass. */
function pavilion(b: MeshBuilder, x0: number, x1: number, z0: number, z1: number, wall: 'z+' | 'z-'): void {
  b.surf = SURF.stone;
  b.box([x0 - 0.12, -3, z0 - 0.12], [x1 + 0.12, 0.75, z1 + 0.12], STONE, STONE, 0.6);
  b.surf = SURF.boards;
  // the side against the house is boards; the other three are glass
  const zw = wall === 'z+' ? z1 - 0.2 : z0;
  b.box([x0, 0.75, zw], [x1, 3.6, zw + 0.2], TIMBER[1]);
  const zg = wall === 'z+' ? z0 : z1;
  const sg = wall === 'z+' ? -1 : 1;
  b.surf = SURF.glass;
  b.quad([x0, 0.75, zg], [x1, 0.75, zg], [x1, 3.6, zg], [x0, 3.6, zg], LIT, [0, 0, sg], 0, 0.6);
  for (const s of [-1, 1]) {
    const x = s > 0 ? x1 : x0;
    b.quad([x, 0.75, z0], [x, 0.75, z1], [x, 3.6, z1], [x, 3.6, z0], LIT, [s, 0, 0], 0, 0.6);
  }
  b.surf = SURF.plain;
  const nx = Math.max(2, Math.round((x1 - x0) / 1.7));
  for (let k = 0; k <= nx; k++) {
    const x = x0 + ((x1 - x0) * k) / nx;
    b.box([x - 0.09, 0.75, zg - 0.09 + sg * 0.05], [x + 0.09, 3.6, zg + 0.09 + sg * 0.05], BEAM);
  }
  const nz = Math.max(2, Math.round((z1 - z0) / 1.7));
  for (const s of [-1, 1]) {
    const x = (s > 0 ? x1 : x0) + s * 0.05;
    for (let k = 0; k <= nz; k++) {
      const z = z0 + ((z1 - z0) * k) / nz;
      b.box([x - 0.09, 0.75, z - 0.09], [x + 0.09, 3.6, z + 0.09], BEAM);
    }
  }
  b.box([x0 - 0.1, 0.75, z0 - 0.1], [x1 + 0.1, 1.05, z1 + 0.1], scaleRgb(TIMBER[1], 0.8));
  // the roof, well out over the glass, and a lantern of glass on it
  b.surf = SURF.roof;
  b.box([x0 - 0.8, 3.6, z0 - 0.8], [x1 + 0.8, 3.9, z1 + 0.8], scaleRgb(ROOF[2], 0.8), ROOF[2]);
  b.surf = SURF.plain;
  b.box([x0 - 0.86, 3.52, z0 - 0.86], [x1 + 0.86, 3.64, z1 + 0.86], BEAM);
  b.forceSnow = 2;
  b.box([x0 - 0.7, 3.9, z0 - 0.7], [x1 + 0.7, 4.34, z1 + 0.7], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  const mx = (x0 + x1) / 2;
  const mz = (z0 + z1) / 2;
  b.surf = SURF.glass;
  b.box([mx - 1.6, 3.9, mz - 0.9], [mx + 1.6, 4.9, mz + 0.9], LIT, scaleRgb(GLASS, 1.5), 0.4, 0.35);
  b.surf = SURF.plain;
  b.box([mx - 1.7, 4.9, mz - 1.0], [mx + 1.7, 5.02, mz + 1.0], FRAME, FRAME, 0.8);
  b.surf = SURF.plain;
}

/** Everything added to this building that stands beside it. */
export function addExtras(b: MeshBuilder, kind: BuildingKind, extras: ExtraId[], seed: number): void {
  if (!extras.length) return;
  const has = (x: ExtraId): boolean => extras.includes(x);
  const rnd = mulberry32(seed * 131 + kind.length * 17 + 3);
  if (kind === 'hut' || kind === 'restaurant') {
    const big = kind === 'restaurant';
    const hw = big ? 9.5 : 5.25;
    const z0 = big ? -10.6 : -7.8;
    const z1 = big ? -0.7 : -1.2;
    if (has('porch')) porch(b, hw, hw + 3.3, z0 + (big ? 1.0 : 0.6), z1 - (big ? 0.8 : 0.5));
    if (has('dorm')) {
      // beds under a roof of their own, joined to the left-hand wall
      const w = big ? 5.6 : 5.0;
      const d = big ? 6.6 : 5.6;
      b.push(at(-hw - w / 2 - 0.25, 0, (z0 + z1) / 2 - (big ? 1.0 : 0.2)));
      addChalet(b, rnd, { w, d, timberFloors: 1, balcony: false });
      b.pop();
    }
    if (has('umbrella')) {
      const t = terraceSeats(BUILDING_TYPES[kind].radius, has('terrace'));
      const halfW = ((t.cols * 2.1) / 2 + 0.9) / S;
      umbrellaBar(b, halfW + 2.7, 3.9, [CANVAS[0], CANVAS[2], CANVAS[3]][seed % 3]);
      bulbs(b, [halfW - 0.2, 2.6, 0.6], [halfW + 2.7, 4.4, 3.9], 6, 0.5);
    }
  } else if (kind === 'guesthouse') {
    if (has('spa')) spaWing(b, [-9.4, -5.5, -5.2, 0.6], [-9.0, -6.3, 1.9, 5.0], ['x-', 'z+']);
  } else if (kind === 'hotel') {
    if (has('spa')) spaWing(b, [-12.4, -7.5, -8.4, -1.4], [-11.9, -8.6, 0.0, 4.2], ['x-', 'z+']);
    if (has('carpark')) garageMouth(b, 8.1, 11.7, 4.2, 8.2);
    if (has('conference')) pavilion(b, -6.4, 3.6, -14.6, -9.5, 'z+');
  } else if (kind === 'grand') {
    if (has('spa')) spaWing(b, [-15.0, -8.4, 8.9, 12.4], [-14.2, -9.4, 13.8, 16.2], ['x-', 'z+']);
    if (has('carpark')) garageMouth(b, 10.0, 13.6, 8.8, 12.6);
    if (has('conference')) pavilion(b, -7, 7, -15.6, -9.5, 'z+');
  }
}
