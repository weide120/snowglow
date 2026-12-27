import * as THREE from 'three/webgpu';
import { HOUSE_SCALE, House, HouseParts, houseLocal, houseParts } from '../gen/houses';
import { World } from '../gen/terrain';
import { Trade, TradeKind, tradeInSeason } from '../sim/trades';
import { BEAM, FRAME, GLASS, STONE } from './buildings';
import { BENCH, parasol } from './lodgeParts';
import { MeshBuilder, RGB, SURF, V3, rgb, scaleRgb } from './meshBuilder';

/**
 * What shows of a trade taken up in one of the old houses: a sign hung out on an iron bracket,
 * a painted board over a shop window that is lit after dark, and whatever the trade puts out
 * in front of its door: café tables, crates, a sleigh and its horse, tents on the meadow.
 * Built over the houses' own list, and rebuilt whenever a trade opens or shuts, or the season turns.
 */

const IRON = rgb('#2b2c2e');
const GOLD = rgb('#d9b24a');
const CREAM = rgb('#f0ead8');
const RED = rgb('#c0392b');

type Emblem = 'ring' | 'disc' | 'cross' | 'peak' | 'bars' | 'star';

interface Dress {
  /** the colour of its sign and of the board over the door */
  tint: RGB;
  emblem: Emblem;
  ink: RGB;
  /** a shop window where the house's own window was */
  shop: boolean;
  awning: [RGB, RGB] | null;
}

const DRESS: Record<TradeKind, Dress> = {
  bakery: { tint: rgb('#7a4a22'), emblem: 'ring', ink: GOLD, shop: true, awning: [rgb('#c8402f'), CREAM] },
  grocer: { tint: rgb('#2f5d3a'), emblem: 'disc', ink: rgb('#e2a52c'), shop: true, awning: [rgb('#2f6d45'), CREAM] },
  kindergarten: { tint: rgb('#e2a52c'), emblem: 'star', ink: RED, shop: false, awning: null },
  // (a white cross on green, the sign of first aid: a red cross on white is not a doctor's to hang out)
  doctor: { tint: rgb('#1f8a4c'), emblem: 'cross', ink: rgb('#f4f2ec'), shop: false, awning: null },
  guides: { tint: rgb('#274c77'), emblem: 'peak', ink: rgb('#f4f2ec'), shop: true, awning: null },
  sleighs: { tint: rgb('#6b2d2d'), emblem: 'bars', ink: GOLD, shop: false, awning: null },
  toboggans: { tint: rgb('#8a5a2b'), emblem: 'bars', ink: CREAM, shop: true, awning: null },
  museum: { tint: rgb('#5d2f3f'), emblem: 'ring', ink: GOLD, shop: false, awning: null },
  cinema: { tint: rgb('#1f2a44'), emblem: 'star', ink: GOLD, shop: true, awning: null },
  pool: { tint: rgb('#2a7f9e'), emblem: 'bars', ink: rgb('#f4f2ec'), shop: false, awning: null },
  grouphouse: { tint: rgb('#3e7a4a'), emblem: 'peak', ink: CREAM, shop: false, awning: null },
  campsite: { tint: rgb('#3e7a4a'), emblem: 'peak', ink: rgb('#e2a52c'), shop: false, awning: null },
  disco: { tint: rgb('#3b1f4d'), emblem: 'star', ink: rgb('#e85aa8'), shop: false, awning: null },
  buses: { tint: rgb('#274c77'), emblem: 'bars', ink: rgb('#f4f2ec'), shop: false, awning: null },
};

const M = () => new THREE.Matrix4();

/** The sign: a painted board hung from an iron bracket, edge-on to the wall so that it reads along the street. */
function hangingSign(b: MeshBuilder, x: number, y: number, z: number, d: Dress): void {
  b.surf = SURF.steel;
  b.beam([x, y, z], [x, y, z + 1.32], 0.035, IRON);
  b.beam([x, y - 0.6, z], [x, y - 0.04, z + 0.8], 0.024, IRON);
  for (const zz of [z + 0.5, z + 1.1]) b.beam([x, y, zz], [x, y - 0.15, zz], 0.014, IRON);
  const y1 = y - 0.15;
  const y0 = y1 - 0.8;
  const z0 = z + 0.36;
  const z1 = z + 1.24;
  b.surf = SURF.paint;
  b.box([x - 0.045, y0, z0], [x + 0.045, y1, z1], d.tint);
  // a gilt rim
  b.box([x - 0.055, y0 - 0.03, z0 - 0.03], [x + 0.055, y0 + 0.02, z1 + 0.03], GOLD);
  b.box([x - 0.055, y1 - 0.02, z0 - 0.03], [x + 0.055, y1 + 0.03, z1 + 0.03], GOLD);
  for (const zz of [z0 - 0.03, z1 - 0.02]) b.box([x - 0.055, y0, zz], [x + 0.055, y1, zz + 0.05], GOLD);
  const cy = (y0 + y1) / 2;
  const cz = (z0 + z1) / 2;
  for (const s of [-1, 1]) {
    const fx = x + s * 0.05;
    const n: V3 = [s, 0, 0];
    const q = (ya: number, za: number, yb: number, zb: number, col: RGB): void => b.quad([fx, cy + ya, cz + za], [fx, cy + ya, cz + zb], [fx, cy + yb, cz + zb], [fx, cy + yb, cz + za], col, n);
    const f2 = x + s * 0.056;
    const t = (p: [number, number], r: [number, number], u: [number, number], col: RGB): void => b.tri([f2, cy + p[0], cz + p[1]], [f2, cy + r[0], cz + r[1]], [f2, cy + u[0], cz + u[1]], col, col, col, n);
    if (d.emblem === 'cross') {
      q(-0.26, -0.08, 0.26, 0.08, d.ink);
      q(-0.08, -0.26, 0.08, 0.26, d.ink);
    } else if (d.emblem === 'bars') {
      for (const o of [-0.2, 0, 0.2]) q(o - 0.05, -0.3, o + 0.05, 0.3, d.ink);
    } else if (d.emblem === 'peak') {
      t([-0.24, -0.32], [-0.24, 0.32], [0.26, -0.02], d.ink);
      t([-0.24, 0.0], [-0.24, 0.34], [0.08, 0.2], scaleRgb(d.ink, 0.8));
    } else if (d.emblem === 'star') {
      t([-0.14, -0.26], [-0.14, 0.26], [0.3, 0], d.ink);
      t([0.14, -0.26], [0.14, 0.26], [-0.3, 0], d.ink);
    } else {
      b.wheel([fx, cy, cz], [1, 0, 0], 0.27, 0.012, 10, d.ink);
      if (d.emblem === 'ring') b.wheel([fx + s * 0.004, cy, cz], [1, 0, 0], 0.14, 0.012, 8, d.tint);
    }
  }
}

/** The painted board on the wall over a door or a window, with a line of gilt lettering. */
function nameBoard(b: MeshBuilder, cx: number, z: number, w: number, d: Dress, glow = 0): void {
  b.surf = SURF.paint;
  b.box([cx - w / 2, 2.5, z + 0.02], [cx + w / 2, 2.84, z + 0.11], d.tint, d.tint, 0.4);
  b.box([cx - w / 2 - 0.04, 2.47, z + 0.02], [cx + w / 2 + 0.04, 2.51, z + 0.13], GOLD);
  // letters: blocks of uneven width with gaps between the words
  let x = cx - w / 2 + 0.22;
  let k = 0;
  while (x < cx + w / 2 - 0.3) {
    const lw = 0.07 + ((k * 7) % 5) * 0.022;
    if (k % 6 !== 4) b.box([x, 2.59, z + 0.11], [x + lw, 2.76, z + 0.125], d.ink, d.ink, 0, glow);
    x += lw + 0.045;
    k++;
  }
}

/** A shop window set over the house's own: a deep white frame, a lit pane, and goods on the ledge. */
function shopWindow(b: MeshBuilder, cx: number, z: number, w: number, kind: TradeKind): void {
  b.surf = SURF.plain;
  b.box([cx - w / 2 - 0.12, 0.96, z], [cx + w / 2 + 0.12, 2.44, z + 0.3], FRAME, FRAME, 0.6);
  b.surf = SURF.glass;
  b.quad([cx - w / 2, 1.08, z + 0.305], [cx + w / 2, 1.08, z + 0.305], [cx + w / 2, 2.34, z + 0.305], [cx - w / 2, 2.34, z + 0.305], scaleRgb(GLASS, 1.25), [0, 0, 1], 0, 0.95);
  b.surf = SURF.plain;
  const n = Math.max(1, Math.round(w / 1.1));
  for (let i = 1; i < n; i++) b.box([cx - w / 2 + (w * i) / n - 0.03, 1.08, z + 0.3], [cx - w / 2 + (w * i) / n + 0.03, 2.34, z + 0.33], FRAME);
  // the ledge, and what is set out on it
  b.box([cx - w / 2 - 0.16, 0.9, z], [cx + w / 2 + 0.16, 0.98, z + 0.42], FRAME, FRAME, 0.7);
  const z0 = z + 0.32;
  b.surf = SURF.paint;
  if (kind === 'bakery') {
    const crust = [rgb('#c8924a'), rgb('#b47a36'), rgb('#d9a860')];
    for (let i = 0; i < Math.floor(w / 0.42); i++) {
      const x = cx - w / 2 + 0.2 + i * 0.42;
      b.box([x, 1.1, z0], [x + 0.3, 1.24 + (i % 2) * 0.05, z0 + 0.09], crust[i % 3]);
      if (i % 2 === 0) b.box([x + 0.02, 1.52, z0], [x + 0.26, 1.62, z0 + 0.08], crust[(i + 1) % 3]);
    }
    b.box([cx - w / 2, 1.46, z0 - 0.01], [cx + w / 2, 1.5, z0 + 0.09], BENCH);
  } else if (kind === 'grocer') {
    const tins = [rgb('#c8402f'), rgb('#e2a52c'), rgb('#2f6f9a'), rgb('#3e7a4a'), CREAM];
    for (let i = 0; i < Math.floor(w / 0.24); i++) {
      const x = cx - w / 2 + 0.1 + i * 0.24;
      const h = 0.18 + ((i * 3) % 4) * 0.07;
      b.box([x, 1.1, z0], [x + 0.17, 1.1 + h, z0 + 0.08], tins[i % 5]);
      if (i % 3 !== 1) b.box([x, 1.56, z0], [x + 0.17, 1.56 + h * 0.8, z0 + 0.08], tins[(i + 2) % 5]);
    }
    b.box([cx - w / 2, 1.5, z0 - 0.01], [cx + w / 2, 1.54, z0 + 0.09], BENCH);
  } else if (kind === 'guides') {
    // a map of the range, and a coil of rope
    b.quad([cx - w / 2 + 0.12, 1.2, z0 + 0.01], [cx + w / 2 - 0.5, 1.2, z0 + 0.01], [cx + w / 2 - 0.5, 2.2, z0 + 0.01], [cx - w / 2 + 0.12, 2.2, z0 + 0.01], rgb('#dfe6d2'), [0, 0, 1]);
    b.tri([cx - w / 2 + 0.2, 1.3, z0 + 0.02], [cx - 0.1, 1.3, z0 + 0.02], [cx - w / 4, 2.0, z0 + 0.02], rgb('#7d8a7a'), rgb('#7d8a7a'), rgb('#f4f6f8'), [0, 0, 1]);
    b.wheel([cx + w / 2 - 0.25, 1.4, z0 + 0.04], [0, 0, 1], 0.17, 0.035, 8, rgb('#d05a2a'), rgb('#2c4257'));
  } else if (kind === 'toboggans') {
    for (const x of [cx - w / 4, cx + w / 4]) {
      for (const o of [-0.13, 0.13]) b.box([x + o - 0.02, 1.1, z0], [x + o + 0.02, 1.9, z0 + 0.05], BENCH);
      for (let i = 0; i < 4; i++) b.box([x - 0.17, 1.22 + i * 0.17, z0 + 0.04], [x + 0.17, 1.27 + i * 0.17, z0 + 0.07], scaleRgb(BENCH, 1.15));
    }
  } else if (kind === 'cinema') {
    // posters behind the glass
    const cols = [rgb('#b23a2e'), rgb('#2f5f8a'), rgb('#c79a3a')];
    const m = Math.max(1, Math.floor(w / 0.75));
    for (let i = 0; i < m; i++) {
      const x = cx - (m * 0.75) / 2 + i * 0.75 + 0.08;
      b.quad([x, 1.18, z0 + 0.01], [x + 0.58, 1.18, z0 + 0.01], [x + 0.58, 2.24, z0 + 0.01], [x, 2.24, z0 + 0.01], cols[i % 3], [0, 0, 1], 0, 0.1);
      b.quad([x + 0.08, 1.78, z0 + 0.02], [x + 0.5, 1.78, z0 + 0.02], [x + 0.5, 2.12, z0 + 0.02], [x + 0.08, 2.12, z0 + 0.02], CREAM, [0, 0, 1], 0, 0.1);
    }
  }
}

function awning(b: MeshBuilder, cx: number, z: number, w: number, cols: [RGB, RGB]): void {
  b.surf = SURF.paint;
  const n = Math.max(4, Math.round(w / 0.36));
  const x0 = cx - w / 2 - 0.2;
  const sw = (w + 0.4) / n;
  for (let i = 0; i < n; i++) {
    const a = x0 + i * sw;
    const c = cols[i % 2];
    b.quad([a, 2.5, z + 0.12], [a + sw, 2.5, z + 0.12], [a + sw, 2.08, z + 1.25], [a, 2.08, z + 1.25], c, [0, 1, 0.4], 0.6);
    b.quad([a, 2.5, z + 0.12], [a + sw, 2.5, z + 0.12], [a + sw, 2.08, z + 1.25], [a, 2.08, z + 1.25], scaleRgb(c, 0.75), [0, -1, -0.4]);
    b.quad([a, 2.08, z + 1.25], [a + sw, 2.08, z + 1.25], [a + sw, 1.92, z + 1.25], [a, 1.92, z + 1.25], c, [0, 0, 1]);
  }
  b.surf = SURF.steel;
  for (const x of [x0, x0 + w + 0.4]) b.beam([x, 2.1, z + 0.1], [x, 2.08, z + 1.25], 0.02, IRON);
}

/** A small round table with two stools. */
function cafeTable(b: MeshBuilder, x: number, y: number, z: number): void {
  b.surf = SURF.steel;
  b.cylinder(x, z, y, y + 0.78, 0.04, 0.04, 5, IRON);
  b.surf = SURF.boards;
  b.cylinder(x, z, y + 0.78, y + 0.84, 0.42, 0.42, 8, BENCH, true, 0.5);
  for (const o of [-0.72, 0.72]) {
    b.cylinder(x + o, z + 0.1, y, y + 0.48, 0.03, 0.03, 4, IRON);
    b.cylinder(x + o, z + 0.1, y + 0.48, y + 0.53, 0.19, 0.19, 6, scaleRgb(BENCH, 0.85), true, 0.5);
  }
}

/** A stand of crates: fruit and greens, tilted toward the street. */
function crates(b: MeshBuilder, x: number, y: number, z: number): void {
  const fill = [rgb('#d9792b'), rgb('#6da34a'), rgb('#c8402f'), rgb('#e0c24a')];
  b.surf = SURF.boards;
  b.box([x - 0.75, y, z - 0.25], [x + 0.75, y + 0.5, z + 0.3], scaleRgb(BENCH, 0.8));
  for (let i = 0; i < 3; i++) {
    const a = x - 0.72 + i * 0.5;
    b.surf = SURF.boards;
    b.box([a, y + 0.5, z - 0.22], [a + 0.44, y + 0.68, z + 0.28], BENCH);
    b.surf = SURF.paint;
    b.box([a + 0.04, y + 0.66, z - 0.18], [a + 0.4, y + 0.74, z + 0.24], fill[i % 4], fill[(i + 1) % 4]);
  }
}

/** A horse, nose toward +z. */
function horse(b: MeshBuilder, x: number, y: number, z: number, coat: RGB): void {
  const dark = scaleRgb(coat, 0.55);
  b.surf = SURF.plain;
  b.box([x - 0.3, y + 1.05, z - 1.0], [x + 0.3, y + 1.72, z + 0.85], coat);
  for (const [lx, lz] of [[-0.2, -0.8], [0.2, -0.8], [-0.2, 0.65], [0.2, 0.65]]) b.box([x + lx - 0.085, y, z + lz - 0.09], [x + lx + 0.085, y + 1.08, z + lz + 0.09], scaleRgb(coat, 0.85));
  b.beam([x, y + 1.5, z + 0.7], [x, y + 2.15, z + 1.2], 0.19, coat);
  b.box([x - 0.14, y + 1.95, z + 1.05], [x + 0.14, y + 2.28, z + 1.7], coat);
  b.box([x - 0.05, y + 1.6, z + 0.55], [x + 0.05, y + 2.32, z + 1.05], dark);
  for (const s of [-0.1, 0.1]) b.box([x + s - 0.03, y + 2.28, z + 1.08], [x + s + 0.03, y + 2.4, z + 1.16], dark);
  b.beam([x, y + 1.6, z - 1.0], [x, y + 0.9, z - 1.25], 0.06, dark);
}

/** A sleigh with a bench and a rug, its shafts toward +z. */
function sleigh(b: MeshBuilder, x: number, y: number, z: number, paint: RGB): void {
  b.surf = SURF.steel;
  for (const s of [-0.55, 0.55]) {
    b.box([x + s - 0.03, y, z - 1.4], [x + s + 0.03, y + 0.06, z + 1.1], IRON);
    b.beam([x + s, y + 0.03, z + 1.1], [x + s, y + 0.75, z + 1.55], 0.03, IRON);
    for (const zz of [-0.9, 0.5]) b.box([x + s - 0.025, y + 0.06, z + zz - 0.03], [x + s + 0.025, y + 0.4, z + zz + 0.03], IRON);
  }
  b.surf = SURF.paint;
  b.box([x - 0.6, y + 0.4, z - 1.3], [x + 0.6, y + 0.5, z + 0.9], paint);
  b.box([x - 0.6, y + 0.5, z - 1.3], [x + 0.6, y + 1.25, z - 1.2], paint);
  for (const s of [-0.6, 0.56]) b.box([x + s, y + 0.5, z - 1.3], [x + s + 0.04, y + 0.95, z + 0.5], paint);
  b.box([x - 0.6, y + 0.5, z + 0.82], [x + 0.6, y + 0.95, z + 0.9], paint);
  b.box([x - 0.52, y + 0.5, z - 1.15], [x + 0.52, y + 0.82, z - 0.6], rgb('#7a2f2f'), rgb('#9a3a3a'), 0.4);
  b.box([x - 0.52, y + 0.5, z - 0.2], [x + 0.52, y + 0.8, z + 0.3], rgb('#7a2f2f'), rgb('#9a3a3a'), 0.4);
  // the shafts out to the horse
  b.surf = SURF.planks;
  for (const s of [-0.42, 0.42]) b.beam([x + s, y + 0.75, z + 1.5], [x + s, y + 1.2, z + 3.6], 0.03, BEAM);
}

/** A farm cart for the summer: four wheels and a ladder frame. */
function cart(b: MeshBuilder, x: number, y: number, z: number): void {
  b.surf = SURF.planks;
  b.box([x - 0.55, y + 0.62, z - 1.4], [x + 0.55, y + 0.7, z + 1.0], BENCH);
  for (const s of [-0.58, 0.58]) {
    b.beam([x + s, y + 0.75, z - 1.4], [x + s * 1.25, y + 1.3, z - 1.4], 0.03, BEAM);
    b.beam([x + s, y + 0.75, z + 1.0], [x + s * 1.25, y + 1.3, z + 1.0], 0.03, BEAM);
    b.beam([x + s * 1.25, y + 1.3, z - 1.4], [x + s * 1.25, y + 1.3, z + 1.0], 0.03, BEAM);
    for (const zz of [-0.95, 0.6]) b.wheel([x + s * 1.12, y + 0.45, z + zz], [1, 0, 0], 0.45, 0.04, 10, BEAM, BENCH);
  }
  for (const s of [-0.42, 0.42]) b.beam([x + s, y + 0.7, z + 1.0], [x + s, y + 1.2, z + 3.4], 0.03, BEAM);
}

/** A wooden toboggan stood on end against a wall that faces +z. */
function toboggan(b: MeshBuilder, x: number, y: number, z: number, lean: number): void {
  b.surf = SURF.planks;
  for (const o of [-0.2, 0.2]) b.beam([x + o, y, z + lean], [x + o, y + 1.55, z + 0.06], 0.028, BENCH);
  for (let i = 0; i < 5; i++) {
    const f = 0.15 + i * 0.17;
    b.box([x - 0.22, y + 1.55 * f, z + lean * (1 - f) + 0.06 * f + 0.02], [x + 0.22, y + 1.55 * f + 0.05, z + lean * (1 - f) + 0.06 * f + 0.07], scaleRgb(BENCH, 1.12));
  }
}

/** A coach, nose toward +x. */
function coach(b: MeshBuilder, x: number, y: number, z: number, paint: RGB, stripe: RGB): void {
  const L = 3.9;
  const w = 1.05;
  b.surf = SURF.paint;
  b.box([x - L, y + 0.4, z - w], [x + L, y + 1.45, z + w], paint, paint, 0.2);
  b.box([x - L, y + 0.75, z - w - 0.01], [x + L, y + 0.98, z + w + 0.01], stripe);
  b.box([x - L, y + 2.35, z - w], [x + L * 0.97, y + 2.62, z + w], paint, paint, 0.6);
  b.surf = SURF.glass;
  b.box([x - L * 0.97, y + 1.45, z - w * 0.99], [x + L * 0.99, y + 2.35, z + w * 0.99], GLASS, paint, 0.6);
  b.surf = SURF.paint;
  for (let q = -L * 0.75; q < L * 0.9; q += L * 0.36) for (const s of [-w, w]) b.box([x + q - 0.07, y + 1.45, z + s - 0.03], [x + q + 0.07, y + 2.35, z + s + 0.03], paint);
  b.surf = SURF.plain;
  for (const q of [-L * 0.6, L * 0.62]) for (const s of [-w - 0.02, w - 0.2]) b.box([x + q - 0.42, y, z + s], [x + q + 0.42, y + 0.84, z + s + 0.22], rgb('#1d1e20'));
}

/** A ridge tent, its door toward +z. */
function tent(b: MeshBuilder, x: number, y: number, z: number, col: RGB, turn: number): void {
  b.push(M().makeTranslation(x, y, z).multiply(M().makeRotationY(turn)));
  b.surf = SURF.paint;
  const w = 1.25;
  const l = 1.7;
  const h = 1.45;
  for (const s of [-1, 1]) b.quad([s * w, 0, -l], [s * w, 0, l], [0, h, l], [0, h, -l], s > 0 ? col : scaleRgb(col, 0.85), [s, 0.8, 0]);
  b.tri([-w, 0, -l], [w, 0, -l], [0, h, -l], scaleRgb(col, 0.7), scaleRgb(col, 0.7), scaleRgb(col, 0.7), [0, 0, -1]);
  b.tri([-w, 0, l], [-0.2, 0, l], [0, h, l], scaleRgb(col, 0.9), scaleRgb(col, 0.9), scaleRgb(col, 0.9), [0, 0, 1]);
  b.tri([w, 0, l], [0.2, 0, l], [0, h, l], scaleRgb(col, 0.9), scaleRgb(col, 0.9), scaleRgb(col, 0.9), [0, 0, 1]);
  b.tri([-0.2, 0, l - 0.02], [0.2, 0, l - 0.02], [0, h, l - 0.02], rgb('#2a2620'), rgb('#2a2620'), rgb('#2a2620'), [0, 0, 1]);
  b.pop();
}

function caravan(b: MeshBuilder, x: number, y: number, z: number, turn: number): void {
  b.push(M().makeTranslation(x, y, z).multiply(M().makeRotationY(turn)));
  b.surf = SURF.paint;
  b.box([-1.1, 0.5, -2.0], [1.1, 2.3, 2.0], CREAM, CREAM, 0.5);
  b.box([-1.11, 1.0, -2.01], [1.11, 1.18, 2.01], rgb('#2f6f9a'));
  b.surf = SURF.glass;
  b.box([-1.12, 1.4, -1.2], [1.12, 1.95, -0.2], GLASS);
  b.box([-0.7, 1.4, 1.98], [0.7, 1.95, 2.02], GLASS);
  b.surf = SURF.plain;
  for (const s of [-1.14, 0.94]) b.box([s, 0, -0.35], [s + 0.2, 0.7, 0.35], rgb('#1d1e20'));
  b.beam([0, 0.55, 2.0], [0, 0.4, 3.0], 0.04, IRON);
  b.pop();
}

function dress(b: MeshBuilder, world: World, h: House, p: HouseParts, t: Trade, winter: boolean): void {
  const d = DRESS[t.kind];
  const z = p.doorZ;
  /** the height of the ground at a place in the house's own plan, against its floor */
  const ground = (lx: number, lz: number): number => {
    const [wx, wz] = houseLocal(h, lx, lz);
    return Math.min(0.6, (world.heightAt(wx, wz) - h.y) / HOUSE_SCALE);
  };
  const open = t.open && tradeInSeason(t.kind, winter);
  hangingSign(b, p.signX, p.signY, z, d);
  if (!t.open) {
    // shut: the sign stays, and boards are nailed over the window
    b.surf = SURF.planks;
    for (const y of [1.25, 1.7, 2.15]) b.box([p.shopX - 0.75, y, z + 0.26], [p.shopX + 0.75, y + 0.2, z + 0.3], scaleRgb(BENCH, 0.7));
    return;
  }
  if (d.shop) {
    shopWindow(b, p.shopX, z, p.shopW, t.kind);
    nameBoard(b, p.shopX, z, p.shopW + 0.5, d);
    if (d.awning && !winter) awning(b, p.shopX, z, p.shopW, d.awning);
  } else nameBoard(b, p.doorX, z + 0.02, 2.3, d, t.kind === 'disco' || t.kind === 'cinema' ? 1 : 0);
  // out in front, toward the side the shop window is on
  const side = Math.sign(p.shopX - p.doorX) || 1;
  const fx = p.doorX + side * 2.6;
  const fz = z + 2.3;
  if (t.kind === 'bakery') {
    cafeTable(b, fx, ground(fx, fz), fz);
    cafeTable(b, fx + side * 1.9, ground(fx + side * 1.9, fz + 0.5), fz + 0.5);
    if (!winter) {
      b.push(M().makeTranslation(fx + side * 0.95, ground(fx, fz), fz + 0.3));
      parasol(b, 0, 0, d.awning![0]);
      b.pop();
    }
  } else if (t.kind === 'grocer') {
    crates(b, p.shopX, ground(p.shopX, z + 1.0), z + 1.05);
  } else if (t.kind === 'kindergarten') {
    // a fenced yard with a slide, and pennants over the door
    const x0 = Math.min(p.doorX, p.doorX + side * 4.6) - 0.6;
    const x1 = Math.max(p.doorX, p.doorX + side * 4.6) + 0.6;
    const z1 = z + 4.2;
    const paint = [RED, rgb('#e2a52c'), rgb('#2f6f9a'), rgb('#3e7a4a')];
    b.surf = SURF.paint;
    let k = 0;
    for (let x = x0; x <= x1 + 0.01; x += 0.36) b.box([x - 0.07, ground(x, z1), z1 - 0.03], [x + 0.07, ground(x, z1) + 1.0, z1 + 0.03], paint[k++ % 4], paint[k % 4], 0.4);
    for (const x of [x0, x1]) for (let zz = z + 0.3; zz < z1; zz += 0.36) b.box([x - 0.03, ground(x, zz), zz - 0.07], [x + 0.03, ground(x, zz) + 1.0, zz + 0.07], paint[k++ % 4], paint[k % 4], 0.4);
    const sx = fx + side * 0.8;
    const sy = ground(sx, fz);
    b.box([sx - 0.3, sy, fz - 0.9], [sx + 0.3, sy + 1.3, fz - 0.4], paint[2]);
    b.quad([sx - 0.28, sy + 1.3, fz - 0.4], [sx + 0.28, sy + 1.3, fz - 0.4], [sx + 0.28, sy + 0.1, fz + 1.5], [sx - 0.28, sy + 0.1, fz + 1.5], paint[1], [0, 1, 0.6], 0.5);
    for (const o of [-0.3, 0.3]) b.beam([sx + o, sy + 1.42, fz - 0.4], [sx + o, sy + 0.22, fz + 1.5], 0.035, RED);
    for (let i = 0; i < 7; i++) {
      const x = p.doorX - 1.5 + i * 0.5;
      b.tri([x, 2.46, z + 0.14], [x + 0.36, 2.46, z + 0.14], [x + 0.18, 2.12, z + 0.14], paint[i % 4], paint[i % 4], paint[i % 4], [0, 0, 1]);
    }
  } else if (t.kind === 'doctor') {
    // a lit box with the cross beside the door, and a bench for those who wait
    b.surf = SURF.paint;
    const x = p.doorX - side * 1.25;
    b.box([x - 0.3, 1.7, z + 0.02], [x + 0.3, 2.3, z + 0.14], rgb('#1f8a4c'), rgb('#1f8a4c'), 0.5, 0.9);
    b.box([x - 0.06, 1.8, z + 0.14], [x + 0.06, 2.2, z + 0.16], rgb('#f4f2ec'), rgb('#f4f2ec'), 0, 0.6);
    b.box([x - 0.2, 1.94, z + 0.14], [x + 0.2, 2.06, z + 0.16], rgb('#f4f2ec'), rgb('#f4f2ec'), 0, 0.6);
  } else if (t.kind === 'guides') {
    // a board on two posts with the day's tours, and a pennant
    const by = ground(fx, fz);
    b.surf = SURF.planks;
    for (const o of [-0.7, 0.7]) b.box([fx + o - 0.06, by, fz - 0.06], [fx + o + 0.06, by + 2.1, fz + 0.06], BEAM);
    b.box([fx - 0.85, by + 0.95, fz - 0.04], [fx + 0.85, by + 2.0, fz + 0.04], rgb('#dfe6d2'), BEAM, 0.6);
    b.box([fx - 1.0, by + 2.0, fz - 0.25], [fx + 1.0, by + 2.1, fz + 0.25], BEAM, BEAM, 0.9);
    b.surf = SURF.paint;
    for (let i = 0; i < 4; i++) b.box([fx - 0.7, by + 1.1 + i * 0.2, fz + 0.04], [fx + 0.3 - (i % 2) * 0.3, by + 1.17 + i * 0.2, fz + 0.05], rgb('#3a3f45'));
    b.wheel([p.doorX - side * 1.3, 1.7, z + 0.1], [0, 0, 1], 0.24, 0.05, 8, rgb('#d05a2a'), scaleRgb(STONE, 0.5));
  } else if (t.kind === 'sleighs') {
    const sx = p.doorX + side * 3.3;
    const sz = z + 2.6;
    const gy = ground(sx, sz);
    b.push(M().makeTranslation(sx, gy, sz).multiply(M().makeRotationY(-side * 1.1)));
    if (winter) sleigh(b, 0, 0, 0, d.tint);
    else cart(b, 0, 0, 0);
    horse(b, 0, 0, 2.7, rgb('#6a4a32'));
    b.pop();
  } else if (t.kind === 'toboggans') {
    // stood against the wall on the far side of the door from the window
    for (let i = 0; i < 3; i++) toboggan(b, p.doorX - side * (1.25 + i * 0.52), 0.75, z, 0.4 + (i % 2) * 0.08);
  } else if (t.kind === 'museum') {
    // a long banner on its own pole before the house, and an old cart wheel against the wall
    const x = fx + side * 0.6;
    const bz = fz + 0.6;
    const by = ground(x, bz);
    b.surf = SURF.steel;
    b.cylinder(x, bz, by, by + 5.2, 0.06, 0.045, 5, IRON);
    b.beam([x, by + 5.0, bz], [x + 0.95, by + 5.0, bz], 0.025, IRON);
    b.surf = SURF.paint;
    b.box([x + 0.1, by + 2.3, bz - 0.015], [x + 0.9, by + 4.97, bz + 0.015], d.tint);
    for (const s of [-1, 1]) {
      const q = bz + s * 0.02;
      b.box([x + 0.22, by + 4.1, Math.min(q, bz)], [x + 0.78, by + 4.5, Math.max(q, bz)], GOLD);
      b.box([x + 0.22, by + 2.7, Math.min(q, bz)], [x + 0.78, by + 2.78, Math.max(q, bz)], GOLD);
      b.box([x + 0.22, by + 3.0, Math.min(q, bz)], [x + 0.78, by + 3.06, Math.max(q, bz)], GOLD);
    }
    b.surf = SURF.planks;
    const wx = p.doorX - side * 1.8;
    b.wheel([wx, 1.3, z + 0.42], [0, 0.25, 1], 0.62, 0.05, 10, BEAM, BENCH);
  } else if (t.kind === 'cinema') {
    // a canopy over the door with a row of bulbs
    b.surf = SURF.paint;
    b.box([p.doorX - 1.5, 2.95, z], [p.doorX + 1.5, 3.2, z + 1.3], d.tint, d.tint, 0.7);
    for (let i = 0; i < 8; i++) b.box([p.doorX - 1.4 + i * 0.4 - 0.05, 2.88, z + 1.24], [p.doorX - 1.4 + i * 0.4 + 0.05, 2.96, z + 1.32], rgb('#fff1c4'), rgb('#fff1c4'), 0, 1);
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) b.box([p.doorX + s * 1.5 - 0.05, 2.88, z + 0.2 + i * 0.45], [p.doorX + s * 1.5 + 0.05, 2.96, z + 0.28 + i * 0.45], rgb('#fff1c4'), rgb('#fff1c4'), 0, 1);
  } else if (t.kind === 'pool') {
    // a glazed hall against the front, the water lit from below
    const x0 = Math.min(p.shopX - 1.9, p.shopX + 1.9);
    const x1 = x0 + 3.8;
    const z1 = z + 3.2;
    const gy = Math.min(0, ground(p.shopX, z1));
    b.surf = SURF.concrete;
    b.box([x0, gy - 1, z], [x1, 0.8, z1], rgb('#c9c6bf'), rgb('#c9c6bf'), 0.3);
    b.surf = SURF.water;
    b.quad([x0 + 0.3, 0.82, z + 0.3], [x1 - 0.3, 0.82, z + 0.3], [x1 - 0.3, 0.82, z1 - 0.3], [x0 + 0.3, 0.82, z1 - 0.3], rgb('#3fa7c4'), [0, 1, 0], 0, 0.5);
    b.surf = SURF.steel;
    for (const x of [x0, (x0 + x1) / 2, x1]) {
      b.box([x - 0.05, 0.8, z1 - 0.05], [x + 0.05, 2.5, z1 + 0.05], rgb('#e8eaec'));
      b.beam([x, 2.5, z1], [x, 3.05, z], 0.05, rgb('#e8eaec'));
    }
    b.box([x0, 2.44, z1 - 0.05], [x1, 2.54, z1 + 0.05], rgb('#e8eaec'));
    b.surf = SURF.glass;
    const glass = scaleRgb(GLASS, 1.7);
    b.quad([x0, 0.85, z1], [x1, 0.85, z1], [x1, 2.44, z1], [x0, 2.44, z1], glass, [0, 0, 1], 0, 0.5);
    for (const x of [x0, x1]) b.quad([x, 0.85, z], [x, 0.85, z1], [x, 2.5, z1], [x, 3.05, z], glass, [x === x0 ? -1 : 1, 0, 0], 0, 0.5);
    b.quad([x0, 2.5, z1], [x1, 2.5, z1], [x1, 3.05, z], [x0, 3.05, z], glass, [0, 1, 0.3], 0.5, 0.3);
  } else if (t.kind === 'grouphouse') {
    // skis stood in a rack by the door, a long bench, and the house flag
    const x = p.doorX + side * 2.4;
    const cols = ['#d8402f', '#2f6fb5', '#f2f0e8', '#35a06a', '#e0a81c', '#8a4fb0', '#d8402f', '#2f6fb5'].map(rgb);
    b.surf = SURF.planks;
    b.box([x - 1.2, 1.5, z + 0.2], [x + 1.2, 1.6, z + 0.3], BEAM);
    for (const o of [-1.2, 1.2]) b.box([x + o - 0.05, 0.4, z + 0.18], [x + o + 0.05, 1.6, z + 0.32], BEAM);
    b.surf = SURF.paint;
    if (winter) for (let i = 0; i < 8; i++) b.box([x - 1.05 + i * 0.28, 0.75, z + 0.3], [x - 0.97 + i * 0.28, 2.75, z + 0.36], cols[i]);
    b.surf = SURF.steel;
    const px = p.doorX - side * 2.2;
    const py = ground(px, z + 2.4);
    b.cylinder(px, z + 2.4, py, py + 6.0, 0.07, 0.05, 5, rgb('#d9dde0'));
    b.surf = SURF.paint;
    b.box([px + 0.06, py + 4.8, z + 2.38], [px + 1.5, py + 5.8, z + 2.42], d.tint);
    b.box([px + 0.2, py + 5.1, z + 2.37], [px + 0.62, py + 5.5, z + 2.43], CREAM);
  } else if (t.kind === 'campsite') {
    if (open) {
      // tents and caravans on the meadow before the farm
      const cols = [rgb('#d05a2a'), rgb('#2f6f9a'), rgb('#3e7a4a'), rgb('#e2a52c'), rgb('#7a4a8a')];
      const spots: [number, number, number][] = [
        [-5.2, 5.2, 0.4],
        [-2.2, 7.4, -0.2],
        [1.4, 6.2, 0.9],
        [4.6, 7.8, -0.6],
        [6.4, 4.2, 0.2],
        [-6.6, 8.6, 1.3],
      ];
      spots.forEach(([lx, lz, turn], i) => {
        const x = lx;
        const zz = z + lz;
        if (i % 3 === 2) caravan(b, x, ground(x, zz), zz, turn);
        else tent(b, x, ground(x, zz), zz, cols[i % cols.length], turn);
      });
    }
  } else if (t.kind === 'disco') {
    // tubes of light round the door
    b.surf = SURF.paint;
    const x = p.doorX;
    for (const s of [-1, 1]) b.box([x + s * 0.95 - 0.04, 0.8, z + 0.1], [x + s * 0.95 + 0.04, 3.05, z + 0.18], d.ink, d.ink, 0, 1);
    b.box([x - 0.99, 3.0, z + 0.1], [x + 0.99, 3.08, z + 0.18], rgb('#4ac6d8'), rgb('#4ac6d8'), 0, 1);
    b.surf = SURF.steel;
    // a rope on two posts along the way to the door, clear of the steps
    const rx = x - side * 1.7;
    for (const zz of [z + 1.2, z + 3.6]) {
      const gy = ground(rx, zz);
      b.cylinder(rx, zz, gy, gy + 1.0, 0.05, 0.05, 5, GOLD);
    }
    b.beam([rx, ground(rx, z + 1.2) + 0.9, z + 1.2], [rx, ground(rx, z + 3.6) + 0.9, z + 3.6], 0.03, rgb('#7a1f2f'));
  } else if (t.kind === 'buses') {
    // parked along the street, a good way clear of the door
    const cz = z + 5.4;
    coach(b, p.yardX, ground(p.yardX, cz), cz, rgb('#f2f0e8'), d.tint);
  }
}

export interface TradeSigns {
  mesh: THREE.Mesh;
  /** rebuild for the trades as they stand, in this season */
  sync(trades: Trade[], winter: boolean): void;
}

export function createTradeSigns(world: World, material: THREE.Material): TradeSigns {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.visible = false;
  let key = '';
  return {
    mesh,
    sync(trades, winter) {
      const next = `${winter ? 'w' : 's'}|${trades.map((t) => `${t.kind}:${t.house}:${t.open ? 1 : 0}`).join(',')}`;
      if (next === key) return;
      key = next;
      const b = new MeshBuilder();
      const S = HOUSE_SCALE;
      for (const t of trades) {
        const h = world.houses[t.house];
        if (!h) continue;
        b.push(M().makeTranslation(h.x, h.y, h.z).multiply(M().makeRotationY(h.rot)).multiply(M().makeScale(S, S, S)));
        dress(b, world, h, houseParts(h), t, winter);
        b.pop();
      }
      mesh.geometry.dispose();
      mesh.geometry = b.build();
      mesh.visible = trades.length > 0;
    },
  };
}
