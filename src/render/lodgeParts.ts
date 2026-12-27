import { terraceSeats } from '../sim/resort';
import { BEAM, BUILDING_SCALE, GLASS, TIMBER } from './buildings';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';

/** Pieces the player's buildings share: the sun terrace, parasols, flags. Model units are metres divided by the building scale. */

export const S = BUILDING_SCALE;
export const DECK = rgb('#8d6a47');
export const BENCH = rgb('#a47d55');
export const CANVAS = [rgb('#c8402f'), rgb('#f0ead8'), rgb('#e2a52c'), rgb('#2f6f9a')];
export const STEEL = rgb('#8f979e');

/** Deck, long tables with benches either side, and a rail: sized to the seats the simulation fills. */
export function terrace(b: MeshBuilder, radius: number, opts: { deck: boolean; rail: 'timber' | 'glass' | null; parasols: number; more?: boolean }): void {
  const t = terraceSeats(radius, opts.more);
  const m = (v: number) => v / S;
  const halfW = m((t.cols * 2.1) / 2 + 0.9);
  const z1 = m(t.out(t.rows - 1) + 1.5);
  if (opts.deck) {
    b.surf = SURF.boards;
    b.box([-halfW, -1.2, m(0.2)], [halfW, 0.07, z1], scaleRgb(DECK, 0.75), DECK, 0.55);
  }
  // tables stand between each pair of rows; benches are where the guests sit
  const len = m(t.cols * 2.1 - 0.5);
  for (let row = 0; row < t.rows; row++) {
    const z = m(t.out(row));
    b.surf = SURF.boards;
    b.box([-len / 2, 0.5, z - 0.16], [len / 2, 0.56, z + 0.16], scaleRgb(BENCH, 0.8), BENCH, 0.3);
    for (const f of [-0.42, 0, 0.42]) b.box([f * len - 0.05, 0.05, z - 0.13], [f * len + 0.05, 0.5, z + 0.13], scaleRgb(BENCH, 0.7));
    if (row % 2 === 0 && row + 1 < t.rows) {
      const zt = m(t.out(row) + 1.1);
      b.box([-len / 2, 0.8, zt - 0.3], [len / 2, 0.87, zt + 0.3], scaleRgb(BENCH, 0.85), scaleRgb(BENCH, 1.08), 0.2);
      for (const f of [-0.44, -0.15, 0.15, 0.44]) b.box([f * len - 0.06, 0.05, zt - 0.22], [f * len + 0.06, 0.8, zt + 0.22], scaleRgb(BENCH, 0.7));
    }
  }
  if (opts.rail) {
    const y0 = 0.07;
    const glass = opts.rail === 'glass';
    const post = glass ? STEEL : BEAM;
    const n = Math.max(2, Math.round((halfW * 2) / 2.2));
    b.surf = glass ? SURF.steel : SURF.plain;
    for (let k = 0; k <= n; k++) {
      const x = -halfW + (halfW * 2 * k) / n;
      b.box([x - 0.06, y0, z1 - 0.12], [x + 0.06, y0 + 0.95, z1], post);
    }
    for (const sx of [-1, 1]) for (const fz of [0.35, 0.68]) b.box([sx * halfW - 0.06, y0, z1 * fz - 0.06], [sx * halfW + 0.06, y0 + 0.95, z1 * fz + 0.06], post);
    b.box([-halfW - 0.06, y0 + 0.9, z1 - 0.14], [halfW + 0.06, y0 + 1.0, z1 + 0.02], post, post, 0.6);
    for (const sx of [-1, 1]) b.box([sx * halfW - 0.08, y0 + 0.9, z1 * 0.3], [sx * halfW + 0.08, y0 + 1.0, z1], post, post, 0.6);
    if (glass) {
      b.surf = SURF.glass;
      b.box([-halfW, y0 + 0.1, z1 - 0.08], [halfW, y0 + 0.88, z1 - 0.04], scaleRgb(GLASS, 1.5));
      for (const sx of [-1, 1]) b.box([sx * halfW - 0.02, y0 + 0.1, z1 * 0.3], [sx * halfW + 0.02, y0 + 0.88, z1], scaleRgb(GLASS, 1.5));
    } else {
      b.surf = SURF.planks;
      b.box([-halfW, y0 + 0.2, z1 - 0.1], [halfW, y0 + 0.78, z1 - 0.04], scaleRgb(TIMBER[2], 0.95));
      for (const sx of [-1, 1]) b.box([sx * halfW - 0.03, y0 + 0.2, z1 * 0.3], [sx * halfW + 0.03, y0 + 0.78, z1], scaleRgb(TIMBER[2], 0.95));
    }
  }
  // parasols at the corners of the terrace, clear of the tables
  for (let k = 0; k < opts.parasols; k++) {
    const x = (k % 2 ? 1 : -1) * (halfW - 0.5);
    const z = k < 2 ? z1 - 0.7 : z1 * 0.45;
    parasol(b, x, z, CANVAS[k % CANVAS.length]);
  }
  b.surf = SURF.plain;
}

export function parasol(b: MeshBuilder, x: number, z: number, col: RGB): void {
  b.surf = SURF.steel;
  b.cylinder(x, z, 0, 2.5, 0.05, 0.05, 5, STEEL);
  b.surf = SURF.paint;
  b.cylinder(x, z, 2.05, 2.75, 1.7, 0.06, 8, col, true, 0.9);
  b.cylinder(x, z, 1.93, 2.05, 1.7, 1.7, 8, scaleRgb(col, 0.82));
}

/** A flag on a pole. */
export function flag(b: MeshBuilder, x: number, z: number, col: RGB): void {
  b.surf = SURF.steel;
  b.cylinder(x, z, 0, 6.4, 0.07, 0.05, 5, rgb('#d9dde0'));
  b.surf = SURF.paint;
  // a house banner, not a country's flag: one colour with a pale square by the pole
  b.box([x + 0.06, 5.1, z - 0.02], [x + 1.5, 6.2, z + 0.02], col);
  b.box([x + 0.2, 5.42, z - 0.03], [x + 0.66, 5.88, z + 0.03], rgb('#f4e9c8'));
}

