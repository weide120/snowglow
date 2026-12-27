import * as THREE from 'three/webgpu';
import { BUILDING_TYPES } from '../sim/resort';
import { BEAM, FRAME, GLASS, ROOF, SNOW, STONE, TIMBER, addChalet, gableRoof, roofOpts, solarPanels, windowAt } from './buildings';
import { BENCH, DECK, STEEL, flag, terrace } from './lodgeParts';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';
import { addSnowcat } from './snowcats';

/**
 * The buildings beyond huts and hotels: places to stay small and grand, things to do after
 * skiing, and the sheds the resort is run from. Front towards +z, as in `lodges.ts`; lengths
 * are metres divided by the building scale.
 */

type V3 = [number, number, number];
const M = () => new THREE.Matrix4();
/** Move, turn about the vertical, and scale. */
export const at = (x: number, y: number, z: number, ry = 0, s = 1): THREE.Matrix4 => M().makeTranslation(x, y, z).multiply(M().makeRotationY(ry)).multiply(M().makeScale(s, s, s));

export const DARK = rgb('#2b3036');
export const CONCRETE = rgb('#b3b0aa');
export const LAMP = rgb('#f3e2b4');
export const SIGNAL = rgb('#e2622a');
export const ICE = rgb('#cfe7f3');
export const WATER = rgb('#35b3c4');

/** A lamp on a post: its head glows after dusk. */
export function lamp(b: MeshBuilder, x: number, z: number, h = 3.1, y0 = 0): void {
  b.surf = SURF.steel;
  b.cylinder(x, z, y0, y0 + h, 0.07, 0.05, 5, DARK);
  b.surf = SURF.plain;
  b.box([x - 0.17, y0 + h, z - 0.17], [x + 0.17, y0 + h + 0.3, z + 0.17], LAMP, rgb('#3a3a3a'), 0.6, 1);
}

/** A low light by a path or a pool. */
export function bollard(b: MeshBuilder, x: number, z: number, y0 = 0): void {
  b.surf = SURF.steel;
  b.box([x - 0.07, y0, z - 0.07], [x + 0.07, y0 + 0.55, z + 0.07], DARK);
  b.surf = SURF.plain;
  b.box([x - 0.1, y0 + 0.55, z - 0.1], [x + 0.1, y0 + 0.72, z + 0.1], LAMP, LAMP, 0, 1);
}

/** A string of bulbs sagging between two points. */
export function bulbs(b: MeshBuilder, p: V3, q: V3, n: number, sag = 0.5): void {
  const pt = (t: number): V3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t - Math.sin(t * Math.PI) * sag, p[2] + (q[2] - p[2]) * t];
  const cols = [rgb('#ffe9b0'), rgb('#ffd27a'), rgb('#fff4d8')];
  b.surf = SURF.plain;
  for (let k = 0; k < n; k++) b.beam(pt(k / n), pt((k + 1) / n), 0.018, DARK);
  for (let k = 1; k < n; k++) {
    const c = pt(k / n);
    const col = cols[k % cols.length];
    b.box([c[0] - 0.075, c[1] - 0.17, c[2] - 0.075], [c[0] + 0.075, c[1] - 0.02, c[2] + 0.075], col, col, 0, 0.9);
  }
}

/** The outline of a rectangle with rounded corners, anticlockwise seen from above, centred on (cx, cz). */
function roundedRect(cx: number, cz: number, hx: number, hz: number, r: number, perCorner = 4): [number, number][] {
  const out: [number, number][] = [];
  const corners: [number, number, number][] = [
    [hx - r, hz - r, 0],
    [-(hx - r), hz - r, Math.PI / 2],
    [-(hx - r), -(hz - r), Math.PI],
    [hx - r, -(hz - r), Math.PI * 1.5],
  ];
  for (const [x, z, a0] of corners) {
    for (let k = 0; k <= perCorner; k++) {
      const a = a0 + (k / perCorner) * (Math.PI / 2);
      out.push([cx + x + Math.cos(a) * r, cz + z + Math.sin(a) * r]);
    }
  }
  return out;
}

/** An ellipse as an outline. */
export function ellipse(cx: number, cz: number, rx: number, rz: number, sides: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2;
    out.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]);
  }
  return out;
}

/** A flat face filling an outline at height y. */
export function fill(b: MeshBuilder, pts: [number, number][], y: number, col: RGB, snow = 0, glow = 0): void {
  let cx = 0;
  let cz = 0;
  for (const p of pts) {
    cx += p[0] / pts.length;
    cz += p[1] / pts.length;
  }
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k];
    const q = pts[(k + 1) % pts.length];
    b.tri([cx, y, cz], [p[0], y, p[1]], [q[0], y, q[1]], col, col, col, [0, 1, 0], snow, snow, snow, glow);
  }
}

/** A wall standing on an outline: `width` thick, growing outward, from y0 to y1, with a cap that can hold snow. `skip(k)` leaves a gap. */
export function wallAlong(b: MeshBuilder, pts: [number, number][], width: number, y0: number, y1: number, side: RGB, top: RGB, snow = 0, skip?: (k: number) => boolean): void {
  let cx = 0;
  let cz = 0;
  for (const p of pts) {
    cx += p[0] / pts.length;
    cz += p[1] / pts.length;
  }
  const out = (p: [number, number]): [number, number] => {
    const dx = p[0] - cx;
    const dz = p[1] - cz;
    const l = Math.hypot(dx, dz) || 1;
    return [p[0] + (dx / l) * width, p[1] + (dz / l) * width];
  };
  for (let k = 0; k < pts.length; k++) {
    if (skip?.(k)) continue;
    const p = pts[k];
    const q = pts[(k + 1) % pts.length];
    const po = out(p);
    const qo = out(q);
    const nx = (p[0] + q[0]) / 2 - cx;
    const nz = (p[1] + q[1]) / 2 - cz;
    b.quad([po[0], y0, po[1]], [qo[0], y0, qo[1]], [qo[0], y1, qo[1]], [po[0], y1, po[1]], side, [nx, 0, nz]);
    b.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], scaleRgb(side, 0.85), [-nx, 0, -nz]);
    b.quad([p[0], y1, p[1]], [q[0], y1, q[1]], [qo[0], y1, qo[1]], [po[0], y1, po[1]], top, [0, 1, 0], snow);
  }
}

/** A roof in one plane over a box from z0 (back) to z1 (front), at height h0 at the back and h1 at the front, with its winter snow. */
export function monoRoof(b: MeshBuilder, x0: number, x1: number, z0: number, z1: number, h0: number, h1: number, col: RGB, over = 0.6): void {
  const run = z1 - z0;
  const pitch = Math.atan((h1 - h0) / run);
  const L = run / Math.cos(pitch);
  b.push(M().makeTranslation(0, h0 + 0.06, z0).multiply(M().makeRotationX(-pitch)));
  b.surf = SURF.roof;
  b.box([x0 - over, 0, -over], [x1 + over, 0.26, L + over], scaleRgb(col, 0.8), col);
  b.surf = SURF.plain;
  b.box([x0 - over - 0.05, -0.1, L + over - 0.1], [x1 + over + 0.05, 0.32, L + over + 0.08], BEAM);
  b.box([x0 - over - 0.05, -0.1, -over - 0.08], [x1 + over + 0.05, 0.32, -over + 0.1], BEAM);
  b.forceSnow = 2;
  b.box([x0 - over + 0.12, 0.26, -over + 0.12], [x1 + over - 0.12, 0.7, L + over - 0.12], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  if (roofOpts.solar) solarPanels(b, x0 - over + 0.35, x1 + over - 0.35, -over + 0.35, L + over - 0.35, 0.8, true);
  b.pop();
}

/** Side walls of a box under a roof in one plane: each a slanted quad from back to front. */
export function slantWalls(b: MeshBuilder, x0: number, x1: number, z0: number, z1: number, y0: number, h0: number, h1: number, col: RGB): void {
  b.quad([x1, y0, z0], [x1, y0, z1], [x1, h1, z1], [x1, h0, z0], col, [1, 0, 0]);
  b.quad([x0, y0, z0], [x0, y0, z1], [x0, h1, z1], [x0, h0, z0], col, [-1, 0, 0]);
}

/** A sectional door, shut: panels with a row of small windows. Stands on the plane z, facing +z. */
export function rollerDoor(b: MeshBuilder, x0: number, x1: number, y0: number, y1: number, z: number, col: RGB, lit = 0.35): void {
  b.surf = SURF.paint;
  b.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], col, [0, 0, 1]);
  b.surf = SURF.plain;
  const rows = Math.max(3, Math.round((y1 - y0) / 0.6));
  for (let k = 1; k < rows; k++) {
    const y = y0 + ((y1 - y0) * k) / rows;
    b.quad([x0, y - 0.025, z + 0.012], [x1, y - 0.025, z + 0.012], [x1, y + 0.025, z + 0.012], [x0, y + 0.025, z + 0.012], scaleRgb(col, 0.7), [0, 0, 1]);
  }
  const yw = y0 + (y1 - y0) * 0.66;
  const n = Math.max(2, Math.round((x1 - x0) / 1.1));
  b.surf = SURF.glass;
  for (let k = 0; k < n; k++) {
    const xa = x0 + ((x1 - x0) * (k + 0.2)) / n;
    const xb = x0 + ((x1 - x0) * (k + 0.8)) / n;
    b.quad([xa, yw, z + 0.02], [xb, yw, z + 0.02], [xb, yw + 0.42, z + 0.02], [xa, yw + 0.42, z + 0.02], GLASS, [0, 0, 1], 0, lit);
  }
  b.surf = SURF.plain;
}

/** A board with a lit band of lettering, facing +z. */
export function sign(b: MeshBuilder, x: number, y: number, z: number, w: number, col: RGB, glow = 0.55): void {
  b.surf = SURF.paint;
  b.box([x - w / 2, y, z - 0.05], [x + w / 2, y + 0.7, z + 0.05], col);
  b.box([x - w / 2 + 0.2, y + 0.2, z + 0.05], [x + w / 2 - 0.2, y + 0.5, z + 0.08], rgb('#f4e9c8'), rgb('#f4e9c8'), 0, glow);
  b.surf = SURF.plain;
}

// ───────────────────────────── places to stay ─────────────────────────────

/** Three small chalets round a lamp, each with its own colours. */
export function addChalets(b: MeshBuilder, rnd: () => number): void {
  const spots: [number, number, number][] = [
    [-5.7, -2.6, 0.3],
    [0.2, -5.5, 0],
    [5.9, -2.2, -0.34],
  ];
  for (const [x, z, ry] of spots) {
    b.push(at(x, 0, z, ry, 0.7));
    addChalet(b, rnd, { w: 6.8, d: 7.4, timberFloors: 1, balcony: true });
    b.pop();
    // flagstones from the door to the lamp in the middle
    const fx = x + Math.sin(ry) * 3.6;
    const fz = z + Math.cos(ry) * 3.6;
    b.surf = SURF.stone;
    for (let k = 0; k < 4; k++) {
      const t = (k + 0.5) / 4.6;
      const px = fx + (0.2 - fx) * t;
      const pz = fz + (2.6 - fz) * t;
      b.box([px - 0.42, -0.5, pz - 0.34], [px + 0.42, 0.06, pz + 0.34], scaleRgb(STONE, 0.9), STONE, 0.5);
    }
  }
  lamp(b, 0.2, 2.6, 3.0);
  // a rail fence along the front, and a sledge left by a door
  b.surf = SURF.plain;
  for (let k = -3; k <= 3; k++) {
    if (k === 0) continue;
    const x = k * 2.3;
    b.box([x - 0.09, -0.6, 5.6], [x + 0.09, 0.95, 5.78], BEAM, BEAM, 0.8);
  }
  for (const s of [-1, 1]) for (const y of [0.42, 0.78]) b.box([s * 2.3, y, 5.64], [s * 6.9, y + 0.1, 5.74], scaleRgb(TIMBER[2], 0.9), scaleRgb(TIMBER[2], 0.9), 0.7);
  b.surf = SURF.boards;
  b.push(at(-2.6, 0, 0.6, 0.5));
  for (const s of [-1, 1]) b.box([s * 0.28 - 0.03, 0.02, -0.7], [s * 0.28 + 0.03, 0.14, 0.7], BEAM);
  b.box([-0.32, 0.26, -0.55], [0.32, 0.31, 0.55], scaleRgb(BENCH, 1.05), scaleRgb(BENCH, 1.05), 0.3);
  for (const z of [-0.4, 0.4]) for (const s of [-1, 1]) b.box([s * 0.28 - 0.025, 0.12, z - 0.025], [s * 0.28 + 0.025, 0.27, z + 0.025], BEAM);
  b.pop();
  b.surf = SURF.plain;
}

/** A grand hotel: a tall main house between two wings, a corner tower, a winter garden and a canopy over the door. */
export function addGrand(b: MeshBuilder, rnd: () => number): void {
  for (const s of [-1, 1]) {
    b.push(at(s * 11.2, 0, -2.5));
    addChalet(b, rnd, { w: 7.6, d: 13, timberFloors: 3, balcony: true });
    b.pop();
  }
  b.push(at(0, 0, -1.5));
  addChalet(b, rnd, { w: 15.5, d: 16, timberFloors: 4, balcony: true });
  b.pop();
  const front = 6.5;

  // the tower on the right-hand corner of the main house, under a steep pointed roof
  const tx = 7.9;
  const tz = front - 0.4;
  const th = 17.6;
  const plaster = rgb('#efe9dc');
  b.surf = SURF.stone;
  b.box([tx - 2.0, -2.5, tz - 2.0], [tx + 2.0, 0.75, tz + 2.0], STONE, STONE, 0.7);
  b.surf = SURF.plaster;
  b.box([tx - 1.85, 0.75, tz - 1.85], [tx + 1.85, th, tz + 1.85], plaster);
  b.surf = SURF.plain;
  b.box([tx - 2.0, th - 0.3, tz - 2.0], [tx + 2.0, th + 0.05, tz + 2.0], BEAM);
  for (let f = 0; f < 5; f++) {
    const y = 1.4 + f * 3.1;
    windowAt(b, tx, y, tz + 1.85, 0, 1, 1.0, 1.5, rnd() < 0.7 ? 0.7 : 0, null);
    windowAt(b, tx + 1.85, y, tz, 1, 0, 1.0, 1.5, rnd() < 0.7 ? 0.7 : 0, null);
  }
  const roof = ROOF[1];
  const apex: V3 = [tx, th + 6.2, tz];
  const c: V3[] = [
    [tx - 2.3, th, tz - 2.3],
    [tx + 2.3, th, tz - 2.3],
    [tx + 2.3, th, tz + 2.3],
    [tx - 2.3, th, tz + 2.3],
  ];
  b.surf = SURF.roof;
  for (let i = 0; i < 4; i++) {
    const p = c[i];
    const q = c[(i + 1) % 4];
    b.tri(p, q, apex, roof, roof, scaleRgb(roof, 1.2), [p[0] + q[0] - 2 * tx, 1, p[2] + q[2] - 2 * tz], 0.6, 0.6, 1);
  }
  b.surf = SURF.paint;
  b.box([tx - 0.05, th + 6.1, tz - 0.05], [tx + 0.05, th + 8.0, tz + 0.05], rgb('#d9b24a'));
  b.box([tx + 0.05, th + 7.2, tz - 0.02], [tx + 1.1, th + 7.9, tz + 0.02], rgb('#7a2f2a'));

  // the winter garden in front of the left wing: glass on a stone base
  b.surf = SURF.stone;
  b.box([-14.4, -2.5, 4.0], [-8.2, 0.75, 8.2], STONE, STONE, 0.6);
  b.surf = SURF.glass;
  b.box([-14.3, 0.75, 4.0], [-8.3, 3.6, 8.1], scaleRgb(GLASS, 1.3), scaleRgb(GLASS, 1.3), 0, 0.14);
  b.surf = SURF.plain;
  for (let k = 0; k <= 5; k++) b.box([-14.3 + k * 1.2 - 0.07, 0.75, 8.04], [-14.3 + k * 1.2 + 0.07, 3.6, 8.2], FRAME);
  for (let k = 0; k <= 3; k++) b.box([-14.42, 0.75, 4.2 + k * 1.3 - 0.07], [-14.26, 3.6, 4.2 + k * 1.3 + 0.07], FRAME);
  b.box([-14.42, 2.5, 8.04], [-8.2, 2.62, 8.2], FRAME);
  b.surf = SURF.roof;
  b.box([-14.6, 3.6, 3.9], [-8.0, 3.84, 8.4], scaleRgb(ROOF[2], 0.8), ROOF[2]);
  b.forceSnow = 2;
  b.box([-14.5, 3.84, 4.0], [-8.1, 4.3, 8.3], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;

  // a canopy on four posts over the door, a carpet up the steps, the name in lights
  b.surf = SURF.plain;
  for (const s of [-1, 1]) for (const z of [front + 0.5, front + 3.9]) b.box([s * 3.2 - 0.16, 0, z - 0.16], [s * 3.2 + 0.16, 3.5, z + 0.16], BEAM);
  b.surf = SURF.roof;
  b.box([-3.8, 3.5, front], [3.8, 3.76, front + 4.4], scaleRgb(ROOF[1], 0.8), ROOF[1]);
  b.forceSnow = 2;
  b.box([-3.7, 3.76, front + 0.1], [3.7, 4.2, front + 4.3], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  b.surf = SURF.paint;
  b.box([-3.3, 3.8, front + 4.4], [3.3, 4.6, front + 4.52], rgb('#7a2f2a'));
  b.box([-2.9, 4.0, front + 4.52], [2.9, 4.4, front + 4.56], rgb('#e9c979'), rgb('#e9c979'), 0, 0.7);
  b.surf = SURF.plain;
  b.box([-1.1, 0.02, front + 1.6], [1.1, 0.09, front + 6.4], rgb('#8f2a2a'), rgb('#a03232'), 0.15);
  // lamps along the forecourt and a row of banners
  for (const x of [-6.4, -3.9, 3.9, 6.4]) lamp(b, x, front + 6.6, 3.4);
  flag(b, -5.2, front + 4.6, rgb('#7a2f2a'));
  flag(b, 5.2, front + 4.6, rgb('#2f6f9a'));
  flag(b, 11.6, front + 1.2, rgb('#c79a3a'));
  b.surf = SURF.plain;
}

// ───────────────────────────── things to do ─────────────────────────────

/** An umbrella bar: a round counter under a great striped canopy, strings of bulbs, a terrace of benches. */
export function addApres(b: MeshBuilder, rnd: () => number): void {
  const cz = -3.3;
  const canvas = rnd() < 0.5 ? [rgb('#c8402f'), rgb('#f0ead8')] : [rgb('#e2a52c'), rgb('#f0ead8')];
  // a round timber floor and the counter on it
  b.surf = SURF.boards;
  b.cylinder(0, cz, -1.2, 0.12, 4.2, 4.2, 12, scaleRgb(DECK, 0.75), true, 0.4);
  const counter = ellipse(0, cz, 2.0, 2.0, 10);
  b.surf = SURF.planks;
  wallAlong(b, counter, 0.42, 0.12, 1.22, TIMBER[2], scaleRgb(BENCH, 1.1), 0.1);
  // the back bar in the middle: bottles in the light
  b.surf = SURF.boards;
  b.cylinder(0, cz, 0.12, 1.5, 0.8, 0.8, 8, TIMBER[0]);
  b.surf = SURF.plain;
  b.cylinder(0, cz, 1.5, 2.3, 0.72, 0.72, 8, rgb('#ffd9a0'));
  b.forceGlow = 0.9;
  b.cylinder(0, cz, 1.52, 2.28, 0.74, 0.74, 8, rgb('#ffe2b0'));
  b.forceGlow = null;
  // the mast and the canopy: panels of two colours, a valance, snow lying on top
  b.surf = SURF.steel;
  b.cylinder(0, cz, 2.3, 5.3, 0.13, 0.1, 6, STEEL);
  const n = 12;
  const r = 4.5;
  const yRim = 3.05;
  const yTop = 5.0;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2;
    const a1 = ((k + 1) / n) * Math.PI * 2;
    const p: V3 = [Math.cos(a0) * r, yRim, cz + Math.sin(a0) * r];
    const q: V3 = [Math.cos(a1) * r, yRim, cz + Math.sin(a1) * r];
    const col = canvas[k % 2];
    b.surf = SURF.paint;
    b.tri(p, q, [0, yTop, cz], col, col, scaleRgb(col, 1.1), [p[0] + q[0], 2, p[2] + q[2] - 2 * cz], 0.12, 0.12, 0.55);
    // underside, seen from the terrace
    b.tri(p, q, [0, yTop - 0.12, cz], scaleRgb(col, 0.6), scaleRgb(col, 0.6), scaleRgb(col, 0.7), [-(p[0] + q[0]), -2, -(p[2] + q[2] - 2 * cz)]);
    b.quad([p[0], yRim - 0.38, p[2]], [q[0], yRim - 0.38, q[2]], q, p, scaleRgb(col, 0.88), [p[0] + q[0], 0, p[2] + q[2] - 2 * cz]);
    // a spoke under each seam
    b.surf = SURF.steel;
    b.beam([0, yTop - 0.5, cz], [p[0] * 0.98, yRim - 0.05, cz + (p[2] - cz) * 0.98], 0.03, STEEL);
  }
  // heaters glowing under the rim
  b.surf = SURF.plain;
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    const x = Math.cos(a) * 2.9;
    const z = cz + Math.sin(a) * 2.9;
    b.box([x - 0.3, 2.86, z - 0.1], [x + 0.3, 2.98, z + 0.1], rgb('#ff8a3a'), DARK, 0, 1);
  }
  // a stock hut behind, under a low roof
  const hz0 = -7.0;
  const hz1 = -5.6;
  b.surf = SURF.boards;
  b.box([-1.9, -1.2, hz0], [1.9, 2.3, hz1 + 0.6], TIMBER[0]);
  monoRoof(b, -1.9, 1.9, hz0, hz1 + 0.6, 2.3, 2.75, ROOF[0], 0.35);
  // barrels to stand at, either side
  for (const [x, z] of [[-5.5, -1.6], [5.5, -1.6], [-6.1, -3.6], [6.1, -3.6]] as [number, number][]) {
    b.surf = SURF.planks;
    b.cylinder(x, z, 0, 1.15, 0.42, 0.42, 8, TIMBER[1], true, 0.25);
    b.surf = SURF.steel;
    b.cylinder(x, z, 0.3, 0.36, 0.44, 0.44, 8, DARK);
    b.cylinder(x, z, 0.82, 0.88, 0.44, 0.44, 8, DARK);
  }
  // posts at the corners of the terrace carry bulbs back to the mast, and loudspeakers
  const t = BUILDING_TYPES.apres.radius / 1.45;
  const corners: [number, number][] = [
    [-t * 0.84, 0.6],
    [t * 0.84, 0.6],
    [-t * 0.84, 5.3],
    [t * 0.84, 5.3],
  ];
  for (const [x, z] of corners) {
    b.surf = SURF.plain;
    b.box([x - 0.08, 0, z - 0.08], [x + 0.08, 3.5, z + 0.08], BEAM, BEAM, 0.5);
    bulbs(b, [x, 3.45, z], [0, 5.2, cz], 9, 0.7);
  }
  bulbs(b, [corners[2][0], 3.45, corners[2][1]], [corners[3][0], 3.45, corners[3][1]], 14, 0.55);
  for (const [x, z] of [corners[0], corners[1]]) {
    b.surf = SURF.paint;
    b.box([x - 0.24, 2.5, z - 0.2], [x + 0.24, 3.2, z + 0.2], DARK, DARK, 0.5);
  }
  // the name over the way in
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.box([-7.0 + s * 1.2 - 0.07, 0, 2.3], [-7.0 + s * 1.2 + 0.07, 3.0, 2.44], BEAM, BEAM, 0.5);
  sign(b, -7.0, 2.3, 2.42, 2.9, rgb('#2f5f8a'), 0.7);
  terrace(b, BUILDING_TYPES.apres.radius, { deck: true, rail: 'timber', parasols: 0 });
}

/** An ice rink: a sheet of ice inside boards, a hut for skates and punch, lights on masts. */
export function addRink(b: MeshBuilder, rnd: () => number): void {
  const cz = 1.9;
  const outline = roundedRect(0, cz, 8.5, 5.1, 2.4, 4);
  // the slab it is poured on (a hard court in summer), and the ice, which is there only while it is winter
  b.surf = SURF.concrete;
  fill(b, roundedRect(0, cz, 9.0, 5.6, 2.8, 4), 0.05, CONCRETE, 0.2);
  b.surf = SURF.water;
  b.forceSnow = 2;
  fill(b, outline, 0.16, ICE);
  b.forceSnow = null;
  // the boards: white, a red rail on top, a gap at the back for the gate
  b.surf = SURF.paint;
  const gate = (k: number): boolean => {
    const p = outline[k];
    const q = outline[(k + 1) % outline.length];
    return p[1] < cz - 4.9 && q[1] < cz - 4.9 && Math.abs(p[0] + q[0]) < 3;
  };
  wallAlong(b, outline, 0.14, 0.05, 0.92, rgb('#eef0f2'), rgb('#c53a30'), 0.25, gate);
  // the hut: a counter hatch under a low roof, a window, a rack of skates
  const timber = TIMBER[Math.floor(rnd() * TIMBER.length)];
  const z0 = -7.6;
  const z1 = -4.9;
  b.surf = SURF.stone;
  b.box([-3.6, -1.5, z0 - 0.1], [3.6, 0.4, z1 + 0.1], STONE, STONE, 0.6);
  b.surf = SURF.boards;
  b.box([-3.5, 0.4, z0], [3.5, 2.7, z1], timber, scaleRgb(timber, 0.8));
  slantWalls(b, -3.5, 3.5, z0, z1, 2.7, 2.7, 3.3, timber);
  b.quad([-3.5, 2.7, z1], [3.5, 2.7, z1], [3.5, 3.3, z1], [-3.5, 3.3, z1], timber, [0, 0, 1]);
  monoRoof(b, -3.5, 3.5, z0, z1, 2.75, 3.35, ROOF[Math.floor(rnd() * ROOF.length)], 0.6);
  b.surf = SURF.glass;
  b.quad([-2.8, 1.15, z1 + 0.03], [-0.2, 1.15, z1 + 0.03], [-0.2, 2.25, z1 + 0.03], [-2.8, 2.25, z1 + 0.03], rgb('#3a2a1c'), [0, 0, 1], 0, 0.85);
  b.surf = SURF.plain;
  b.box([-3.0, 1.02, z1], [0, 1.15, z1 + 0.5], BEAM, scaleRgb(BENCH, 1.05), 0.3);
  windowAt(b, 2.0, 1.2, z1, 0, 1, 1.3, 1.1, 0.8, null);
  b.box([-0.14, 2.45, z1 + 0.04], [0.14, 2.65, z1 + 0.22], LAMP, rgb('#3a3a3a'), 0, 1);
  // benches to lace up on, either side of the gate
  for (const s of [-1, 1]) {
    b.surf = SURF.boards;
    b.box([s * 2.0, 0.42, cz - 6.0], [s * 5.4, 0.5, cz - 5.6], BENCH, BENCH, 0.4);
    b.surf = SURF.plain;
    for (const x of [s * 2.2, s * 3.7, s * 5.2]) b.box([x - 0.05, 0, cz - 5.95], [x + 0.05, 0.42, cz - 5.65], BEAM);
  }
  // a little machine that planes the ice, parked by the hut
  b.surf = SURF.paint;
  b.box([4.4, 0.25, -6.6], [6.2, 1.25, -5.5], rgb('#2f6f9a'), rgb('#f0f2f4'), 0.4);
  b.box([4.6, 1.25, -6.4], [5.3, 1.75, -5.7], rgb('#f0f2f4'), rgb('#f0f2f4'), 0.4);
  b.surf = SURF.plain;
  for (const x of [4.75, 5.85]) for (const z of [-6.62, -5.48]) b.wheel([x, 0.27, z], [0, 0, 1], 0.27, 0.07, 8, DARK);
  // masts at the corners with floodlights turned in, and bulbs strung along the long sides
  const masts: [number, number][] = [
    [-8.9, cz - 5.5],
    [8.9, cz - 5.5],
    [8.9, cz + 5.5],
    [-8.9, cz + 5.5],
  ];
  for (const [x, z] of masts) {
    b.surf = SURF.steel;
    b.cylinder(x, z, 0, 6.2, 0.1, 0.07, 6, STEEL);
    const ix = -Math.sign(x);
    const iz = -Math.sign(z - cz);
    b.surf = SURF.plain;
    b.push(M().makeTranslation(x + ix * 0.25, 6.15, z + iz * 0.25).multiply(M().makeRotationY(Math.atan2(ix, iz))).multiply(M().makeRotationX(0.7)));
    b.box([-0.4, -0.05, -0.22], [0.4, 0.12, 0.26], DARK, DARK, 0.5);
    b.quad([-0.34, -0.06, -0.18], [0.34, -0.06, -0.18], [0.34, -0.06, 0.22], [-0.34, -0.06, 0.22], rgb('#fff6e0'), [0, -1, 0], 0, 1);
    b.pop();
  }
  bulbs(b, [masts[3][0], 5.2, masts[3][1]], [masts[2][0], 5.2, masts[2][1]], 22, 1.5);
  bulbs(b, [masts[0][0], 5.2, masts[0][1]], [masts[1][0], 5.2, masts[1][1]], 22, 1.5);
  b.surf = SURF.plain;
}

/** Thermal baths: a glass hall under a rising roof, a warm pool under the open sky, a round hot pool, a sauna cabin. */
export function addSpa(b: MeshBuilder, rnd: () => number): void {
  const timber = TIMBER[1 + Math.floor(rnd() * 2)];
  // the hall
  const w = 20;
  const z0 = -11.4;
  const z1 = -5.2;
  const hBack = 3.9;
  const hFront = 7.0;
  b.surf = SURF.stone;
  b.box([-w / 2 - 0.2, -3, z0 - 0.2], [w / 2 + 0.2, 0.9, z1 + 0.2], STONE, STONE, 0.6);
  b.surf = SURF.boards;
  b.box([-w / 2, 0.9, z0], [w / 2, hBack, z0 + 0.3], timber);
  slantWalls(b, -w / 2, w / 2, z0, z1, 0.9, hBack, hFront, timber);
  for (const s of [-1, 1]) for (let c = 0; c < 2; c++) windowAt(b, s * (w / 2), 1.9, z0 + 1.8 + c * 2.6, s, 0, 1.5, 1.4, rnd() < 0.8 ? 0.8 : 0, null);
  b.surf = SURF.glass;
  b.quad([-w / 2, 0.9, z1 - 0.1], [w / 2, 0.9, z1 - 0.1], [w / 2, hFront, z1 - 0.1], [-w / 2, hFront, z1 - 0.1], scaleRgb(GLASS, 1.3), [0, 0, 1], 0, 0.09);
  b.surf = SURF.plain;
  const bays = 9;
  for (let k = 0; k <= bays; k++) {
    const x = -w / 2 + (w * k) / bays;
    b.box([x - 0.14, 0.9, z1 - 0.16], [x + 0.14, hFront, z1 + 0.08], BEAM);
  }
  b.box([-w / 2, 3.6, z1 - 0.14], [w / 2, 3.8, z1 + 0.06], BEAM);
  b.box([-w / 2, 0.9, z1 - 0.14], [w / 2, 1.2, z1 + 0.1], scaleRgb(timber, 0.8));
  monoRoof(b, -w / 2, w / 2, z0, z1 + 1.6, hBack + 0.05, hFront + 0.85, ROOF[2], 0.8);
  for (const s of [-1, 1]) b.box([s * (w / 2 - 0.3) - 0.13, 0.26, z1 + 1.5], [s * (w / 2 - 0.3) + 0.13, hFront + 0.7, z1 + 1.76], BEAM);
  // two flues for the boilers
  b.surf = SURF.steel;
  for (const x of [-6.5, -5.4]) b.cylinder(x, z0 + 1.6, hBack, hBack + 2.8, 0.3, 0.3, 6, STEEL, true, 0.6);
  sign(b, 6.4, 4.1, z1 + 0.12, 4.2, rgb('#2f6f7a'), 0.75);

  // the deck round the pools
  b.surf = SURF.boards;
  b.box([-11.2, -1.4, z1 + 0.2], [11.6, 0.26, 9.4], scaleRgb(DECK, 0.75), DECK, 0.45);
  // the big pool: a stone rim, warm water that never freezes
  const pool = ellipse(-2.2, 1.6, 7.6, 4.4, 20);
  b.surf = SURF.stone;
  wallAlong(b, pool, 0.6, 0.2, 0.46, scaleRgb(STONE, 0.95), rgb('#c9c4bb'), 0.5);
  b.surf = SURF.water;
  fill(b, pool, 0.38, WATER);
  // steps down into it, and a rail
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    b.beam([-2.2 + s * 0.5, 0.46, -2.9], [-2.2 + s * 0.5, 1.2, -2.9], 0.035, STEEL);
    b.beam([-2.2 + s * 0.5, 1.2, -2.9], [-2.2 + s * 0.5, 0.75, -2.0], 0.035, STEEL);
  }
  // the hot pool
  const hot = ellipse(7.6, 6.4, 2.0, 2.0, 12);
  b.surf = SURF.stone;
  wallAlong(b, hot, 0.5, 0.2, 0.62, scaleRgb(STONE, 0.95), rgb('#c9c4bb'), 0.5);
  b.surf = SURF.water;
  fill(b, hot, 0.52, scaleRgb(WATER, 1.15));
  // lights at the water's edge
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.2;
    bollard(b, -2.2 + Math.cos(a) * 8.7, 1.6 + Math.sin(a) * 5.4, 0.26);
  }
  for (const a of [0.6, 2.6, 4.6]) bollard(b, 7.6 + Math.cos(a) * 2.9, 6.4 + Math.sin(a) * 2.9, 0.26);
  // loungers with towels along the front
  for (let k = 0; k < 6; k++) {
    const x = -9.6 + k * 1.75;
    b.surf = SURF.boards;
    b.box([x - 0.42, 0.52, 7.0], [x + 0.42, 0.6, 8.5], BENCH, BENCH, 0.2);
    b.push(M().makeTranslation(x, 0.56, 7.0).multiply(M().makeRotationX(0.75)));
    b.box([-0.42, 0, -0.04], [0.42, 0.9, 0.04], BENCH, BENCH, 0.2);
    b.pop();
    b.surf = SURF.plain;
    for (const z of [7.1, 8.4]) for (const s of [-1, 1]) b.box([x + s * 0.36 - 0.04, 0.26, z - 0.04], [x + s * 0.36 + 0.04, 0.52, z + 0.04], BEAM);
    if (k % 2 === 0) b.box([x - 0.34, 0.6, 7.5], [x + 0.34, 0.66, 8.3], rgb('#f4f1ea'), rgb('#f4f1ea'), 0.1);
  }
  // a glass screen against the wind along the front
  b.surf = SURF.steel;
  for (let k = 0; k <= 9; k++) {
    const x = -11.1 + (22.6 * k) / 9;
    b.box([x - 0.05, 0.26, 9.26], [x + 0.05, 1.38, 9.36], STEEL);
  }
  b.surf = SURF.glass;
  b.box([-11.1, 0.36, 9.29], [11.5, 1.3, 9.33], rgb('#9dbccb'));
  // the sauna: a log cabin with a stovepipe, at the end of the deck
  b.push(at(9.2, 0.2, -1.4, -Math.PI / 2, 0.62));
  addChalet(b, rnd, { w: 6.4, d: 6.0, timberFloors: 1, balcony: false });
  b.pop();
  flag(b, -11.6, 8.6, rgb('#2f6f7a'));
  b.surf = SURF.plain;
}

/** A viewing platform: a steel walkway climbing out over the drop, glass either side, a telescope at the end. */
export function addView(b: MeshBuilder, _rnd: () => number): void {
  const steel = rgb('#59636d');
  const light = rgb('#aeb7bf');
  const grate = rgb('#3a4249');
  // the abutment it springs from, with steps up the back
  b.surf = SURF.concrete;
  b.box([-2.2, -2.5, -4.6], [2.2, 0.9, -1.4], scaleRgb(CONCRETE, 0.92), CONCRETE, 0.5);
  for (let k = 0; k < 3; k++) b.box([-1.4, -1.5, -5.5 + k * 0.3], [1.4, 0.3 + k * 0.2, -4.6], scaleRgb(CONCRETE, 0.92), CONCRETE, 0.6);
  // the walkway, rising gently to its tip
  const slope = 0.2;
  const L = 10.2;
  const deckY = (z: number): number => 0.9 + (z + 1.6) * Math.tan(slope);
  b.push(M().makeTranslation(0, 0.9, -1.6).multiply(M().makeRotationX(-slope)));
  b.surf = SURF.steel;
  b.box([-1.3, -0.1, 0], [1.3, 0, L], grate, grate, 0.25);
  for (const s of [-1, 1]) b.box([s * 1.3 - 0.09, -0.55, 0], [s * 1.3 + 0.09, -0.08, L + 0.4], steel);
  for (let k = 0; k <= 6; k++) b.box([-1.3, -0.42, (L * k) / 6 - 0.06], [1.3, -0.12, (L * k) / 6 + 0.06], steel);
  // the round head at the end
  const head = ellipse(0, L + 2.0, 2.6, 2.6, 10);
  fill(b, head, 0, grate, 0.25);
  wallAlong(b, head, 0.12, -0.5, 0, steel, steel, 0);
  // glass either side, steel posts and a handrail
  for (const s of [-1, 1]) {
    b.surf = SURF.steel;
    for (let k = 0; k <= 7; k++) {
      const z = (L * 0.94 * k) / 7;
      b.box([s * 1.24 - 0.04, 0, z - 0.04], [s * 1.24 + 0.04, 1.15, z + 0.04], steel);
    }
    b.box([s * 1.24 - 0.05, 1.12, 0], [s * 1.24 + 0.05, 1.2, L * 0.96], steel, steel, 0.4);
    for (const y of [0.3, 0.58, 0.86]) b.box([s * 1.24 - 0.018, y, 0], [s * 1.24 + 0.018, y + 0.035, L * 0.95], light);
  }
  // round the head: glass between posts, open where the walkway comes in
  for (let k = 0; k < head.length; k++) {
    const p = head[k];
    const q = head[(k + 1) % head.length];
    if ((p[1] + q[1]) / 2 < L + 0.2) continue;
    b.surf = SURF.steel;
    b.box([p[0] - 0.04, 0, p[1] - 0.04], [p[0] + 0.04, 1.15, p[1] + 0.04], steel);
    b.beam([p[0], 1.16, p[1]], [q[0], 1.16, q[1]], 0.045, steel, 0.4);
    for (const y of [0.32, 0.6, 0.88]) b.beam([p[0], y, p[1]], [q[0], y, q[1]], 0.018, light);
  }
  // a telescope on a post, looking out and a little down
  b.surf = SURF.steel;
  b.cylinder(1.3, L + 3.2, 0, 1.0, 0.07, 0.07, 6, steel);
  b.push(M().makeTranslation(1.3, 1.12, L + 3.2).multiply(M().makeRotationX(0.25)));
  b.surf = SURF.paint;
  b.wheel([0, 0, 0.05], [0, 0, 1], 0.16, 0.42, 8, rgb('#2f6f9a'), DARK);
  b.pop();
  b.pop();
  // struts from a footing under the walkway up to its beams
  b.surf = SURF.concrete;
  b.box([-1.5, -3, 1.6], [1.5, 0.3, 2.8], scaleRgb(CONCRETE, 0.92), CONCRETE, 0.5);
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    b.beam([s * 1.1, 0.3, 2.2], [s * 1.3, deckY(5.6) - 0.5, 5.6], 0.11, steel);
    b.beam([s * 1.1, 0.3, 2.2], [s * 1.3, deckY(8.6) - 0.5, 8.6], 0.09, steel);
    b.beam([s * 1.1, 0.3, 2.2], [s * 1.3, deckY(1.4) - 0.5, 1.4], 0.09, steel);
  }
  // the way in: two posts and a beam with the name
  for (const s of [-1, 1]) b.box([s * 1.6 - 0.09, 0.9, -1.75], [s * 1.6 + 0.09, 4.0, -1.57], steel);
  sign(b, 0, 3.4, -1.66, 3.4, rgb('#24303a'), 0.6);
  // a bench and a board that names the peaks
  b.surf = SURF.boards;
  b.box([-3.9, 0.45, -3.4], [-2.6, 0.52, -2.9], BENCH, BENCH, 0.4);
  b.surf = SURF.plain;
  for (const x of [-3.8, -2.7]) b.box([x - 0.05, 0, -3.35], [x + 0.05, 0.45, -2.95], BEAM);
  for (const x of [2.9, 4.5]) b.box([x - 0.05, 0, -2.3], [x + 0.05, 1.0, -2.2], BEAM, BEAM, 0.5);
  b.push(M().makeTranslation(3.7, 1.0, -2.25).multiply(M().makeRotationX(-0.6)));
  b.surf = SURF.paint;
  b.box([-1.0, 0, -0.03], [1.0, 0.75, 0.03], rgb('#e8e2d0'), rgb('#e8e2d0'), 0.3);
  b.pop();
  flag(b, -3.0, -0.6, rgb('#c8402f'));
  b.surf = SURF.plain;
}

// ───────────────────────────── running the resort ─────────────────────────────

/** A rescue station: the patrol's hut, a bay for the sled under a glazed lookout, a landing pad, a windsock. */
export function addPatrol(b: MeshBuilder, _rnd: () => number): void {
  const white = rgb('#f1eee6');
  const x0 = -4.6;
  const x1 = 1.0;
  const z0 = -5.6;
  const z1 = -1.8;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  // the hut: white walls, a band of signal orange under the eaves, the ridge running across
  b.surf = SURF.stone;
  b.box([x0 - 0.12, -2.5, z0 - 0.12], [x1 + 0.12, 0.75, z1 + 0.12], STONE, STONE, 0.7);
  b.surf = SURF.plaster;
  b.box([x0, 0.75, z0], [x1, 3.2, z1], white);
  b.surf = SURF.paint;
  b.box([x0 - 0.03, 2.55, z0 - 0.03], [x1 + 0.03, 3.2, z1 + 0.03], SIGNAL);
  b.push(at(cx, 0, cz, Math.PI / 2));
  const hw = (z1 - z0) / 2;
  const hd = (x1 - x0) / 2;
  const ridge = 3.2 + hw * Math.tan(0.5);
  b.surf = SURF.planks;
  for (const s of [-1, 1]) b.tri([-hw, 3.2, s * hd], [hw, 3.2, s * hd], [0, ridge, s * hd], TIMBER[0], TIMBER[0], scaleRgb(TIMBER[0], 0.9), [0, 0, s]);
  gableRoof(b, hw * 2, hd * 2, 3.2, 0.5, 0.8, 0.7, ROOF[2]);
  b.pop();
  // door, lamp, windows, and the sign: a white cross on green
  b.surf = SURF.planks;
  b.quad([-1.0, 0.75, z1 + 0.04], [0.2, 0.75, z1 + 0.04], [0.2, 2.45, z1 + 0.04], [-1.0, 2.45, z1 + 0.04], scaleRgb(SIGNAL, 0.8), [0, 0, 1]);
  b.surf = SURF.stone;
  b.box([-1.3, -1.5, z1], [0.5, 0.7, z1 + 0.9], scaleRgb(STONE, 0.92), STONE, 0.8);
  windowAt(b, -3.3, 1.25, z1, 0, 1, 1.2, 1.1, 0.8, null);
  windowAt(b, x0, 1.25, cz, -1, 0, 1.2, 1.1, 0.6, null);
  b.surf = SURF.plain;
  b.box([0.34, 2.05, z1 + 0.04], [0.56, 2.4, z1 + 0.26], LAMP, rgb('#3a3a3a'), 0, 1);
  // the sign by the way in: a white cross on green
  const green = rgb('#1f8a4c');
  b.surf = SURF.steel;
  b.cylinder(-5.6, -0.6, 0, 2.2, 0.06, 0.06, 5, STEEL);
  b.surf = SURF.paint;
  b.box([-6.2, 2.2, -0.66], [-5.0, 3.4, -0.54], green, green, 0.3);
  b.box([-5.74, 2.36, -0.54], [-5.46, 3.24, -0.5], white, white, 0, 0.5);
  b.box([-6.04, 2.66, -0.54], [-5.16, 2.94, -0.5], white, white, 0, 0.5);

  // the bay beside it, with the lookout on its roof
  const g0 = 1.0;
  const g1 = 5.0;
  const gz0 = -5.2;
  b.surf = SURF.concrete;
  b.box([g0, -2.5, gz0], [g1, 2.9, z1], scaleRgb(CONCRETE, 0.95), CONCRETE, 0.5);
  rollerDoor(b, g0 + 0.5, g1 - 0.5, 0.3, 2.5, z1 + 0.02, SIGNAL, 0.4);
  b.surf = SURF.steel;
  b.box([g0 - 0.1, 2.9, gz0 - 0.1], [g1 + 0.1, 3.02, z1 + 0.1], DARK, DARK, 0.6);
  b.surf = SURF.glass;
  b.box([g0 + 0.5, 3.02, gz0 + 0.4], [g1 - 0.4, 4.9, z1 - 0.4], scaleRgb(GLASS, 1.35), scaleRgb(GLASS, 1.35), 0, 0.2);
  b.surf = SURF.plain;
  for (const [x, z] of [[g0 + 0.5, gz0 + 0.4], [g1 - 0.4, gz0 + 0.4], [g0 + 0.5, z1 - 0.4], [g1 - 0.4, z1 - 0.4]] as [number, number][]) b.box([x - 0.08, 3.02, z - 0.08], [x + 0.08, 4.9, z + 0.08], white);
  b.box([g0 + 0.42, 3.02, z1 - 0.48], [g1 - 0.32, 3.5, z1 - 0.34], white);
  // its roof is swept: an orange square with a white cross, to be seen from the air
  b.surf = SURF.paint;
  b.box([g0 + 0.2, 4.9, gz0 + 0.1], [g1 - 0.1, 5.1, z1 - 0.1], SIGNAL, SIGNAL, 0.1);
  const rx = (g0 + g1) / 2 + 0.05;
  const rz = (gz0 + z1) / 2;
  b.box([rx - 0.32, 5.1, rz - 1.15], [rx + 0.32, 5.13, rz + 1.15], white, white, 0.1);
  b.box([rx - 1.15, 5.1, rz - 0.32], [rx + 1.15, 5.13, rz + 0.32], white, white, 0.1);
  // an aerial and a beacon
  b.surf = SURF.steel;
  b.cylinder(g1 - 0.9, gz0 + 0.9, 5.1, 8.2, 0.05, 0.03, 5, STEEL);
  b.surf = SURF.plain;
  b.box([g0 + 0.35, 5.1, z1 - 0.6], [g0 + 0.65, 5.5, z1 - 0.3], rgb('#ff9a2e'), rgb('#ff9a2e'), 0, 1);

  // the snowmobile, ready outside the bay
  b.push(at(3.1, 0, 0.9, 0.25));
  b.surf = SURF.plain;
  b.box([-0.32, 0.05, -1.25], [0.32, 0.42, 0.2], DARK, scaleRgb(DARK, 1.3));
  b.surf = SURF.paint;
  b.box([-0.42, 0.3, -0.5], [0.42, 0.78, 1.3], SIGNAL, scaleRgb(SIGNAL, 1.08), 0.2);
  b.box([-0.3, 0.72, -1.2], [0.3, 0.92, 0.1], DARK, DARK, 0.2);
  b.surf = SURF.glass;
  b.push(M().makeTranslation(0, 0.78, 0.75).multiply(M().makeRotationX(-0.5)));
  b.box([-0.36, 0, -0.03], [0.36, 0.5, 0.03], scaleRgb(GLASS, 1.4));
  b.pop();
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    b.box([s * 0.62 - 0.07, 0.02, 0.5], [s * 0.62 + 0.07, 0.08, 1.9], STEEL);
    b.beam([s * 0.4, 0.5, 1.0], [s * 0.62, 0.08, 1.2], 0.03, STEEL);
  }
  b.pop();
  // the sled the patrol brings people down in, leaning on the wall
  b.push(at(1.5, 0.05, 1.6, -0.2));
  b.surf = SURF.paint;
  b.box([-0.34, 0, -1.05], [0.34, 0.3, 1.05], SIGNAL, scaleRgb(SIGNAL, 0.7), 0.15);
  b.box([-0.26, 0.3, -0.9], [0.26, 0.36, 0.5], rgb('#2f6f9a'), rgb('#2f6f9a'), 0.1);
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    b.beam([s * 0.3, 0.2, 1.05], [s * 0.3, 0.75, 1.75], 0.03, STEEL);
    b.beam([s * 0.3, 0.2, -1.05], [s * 0.3, 0.75, -1.75], 0.03, STEEL);
  }
  b.pop();

  // the landing pad: a ring and an H, kept clear of snow, a light at each corner
  const px = -3.3;
  const pz = 3.4;
  const pad = ellipse(px, pz, 3.0, 3.0, 12);
  b.surf = SURF.concrete;
  fill(b, pad, 0.06, scaleRgb(CONCRETE, 0.8), 0.12);
  b.surf = SURF.paint;
  const yellow = rgb('#e8b923');
  const ring = ellipse(px, pz, 2.35, 2.35, 16);
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k];
    const q = ring[(k + 1) % ring.length];
    const f = 2.6 / 2.35;
    const po: [number, number] = [px + (p[0] - px) * f, pz + (p[1] - pz) * f];
    const qo: [number, number] = [px + (q[0] - px) * f, pz + (q[1] - pz) * f];
    b.quad([p[0], 0.075, p[1]], [q[0], 0.075, q[1]], [qo[0], 0.075, qo[1]], [po[0], 0.075, po[1]], yellow, [0, 1, 0]);
  }
  for (const s of [-1, 1]) b.box([px + s * 0.75 - 0.16, 0.06, pz - 1.15], [px + s * 0.75 + 0.16, 0.08, pz + 1.15], white);
  b.box([px - 0.75, 0.06, pz - 0.16], [px + 0.75, 0.08, pz + 0.16], white);
  b.surf = SURF.plain;
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const x = px + Math.cos(a) * 2.85;
    const z = pz + Math.sin(a) * 2.85;
    b.box([x - 0.09, 0.06, z - 0.09], [x + 0.09, 0.24, z + 0.09], rgb('#ffd27a'), rgb('#ffd27a'), 0, 1);
  }
  // the windsock on its mast
  b.surf = SURF.steel;
  b.cylinder(5.9, 3.6, 0, 5.6, 0.08, 0.05, 6, STEEL);
  b.surf = SURF.paint;
  for (let k = 0; k < 4; k++) {
    const xa = 5.95 + k * 0.42;
    const ra = 0.34 - k * 0.06;
    b.wheel([xa + 0.21, 5.35 - k * 0.05, 3.6], [1, 0, 0], ra, 0.21, 7, k % 2 ? white : SIGNAL);
  }
  flag(b, -5.9, 0.1, SIGNAL);
  b.surf = SURF.plain;
}

/** A snowcat garage: a wide shed with two bays, one machine nosing out and one parked outside, fuel and spares. */
export function addGarage(b: MeshBuilder, rnd: () => number): void {
  const timber = TIMBER[Math.floor(rnd() * TIMBER.length)];
  const x0 = -6.6;
  const x1 = 6.6;
  const z0 = -6.6;
  const z1 = 0;
  const hBack = 3.9;
  const hFront = 5.0;
  const doorH = 3.7;
  const bay = 5.8;
  // floor slab, back and side walls: concrete below, boards above
  b.surf = SURF.concrete;
  b.box([x0 - 0.15, -2.5, z0 - 0.15], [x1 + 0.15, 0.08, z1 + 2.4], scaleRgb(CONCRETE, 0.9), scaleRgb(CONCRETE, 0.9), 0.35);
  b.box([x0, 0.08, z0], [x1, 1.2, z0 + 0.3], CONCRETE);
  for (const s of [-1, 1]) b.box([s > 0 ? x1 - 0.3 : x0, 0.08, z0], [s > 0 ? x1 : x0 + 0.3, 1.2, z1], CONCRETE);
  b.surf = SURF.boards;
  b.box([x0, 1.2, z0], [x1, hBack, z0 + 0.3], timber);
  slantWalls(b, x0, x1, z0, z1, 1.2, hBack, hFront, timber);
  // the front: piers either side of the two doors, and a lintel over them
  const piers: [number, number][] = [
    [x0, -3.3 - bay / 2],
    [-3.3 + bay / 2, 3.3 - bay / 2],
    [3.3 + bay / 2, x1],
  ];
  for (const [a, c] of piers) b.box([a, 0.08, z1 - 0.3], [c, hFront, z1], timber);
  b.box([x0, doorH, z1 - 0.3], [x1, hFront, z1], timber);
  b.surf = SURF.plain;
  b.box([x0, doorH - 0.12, z1 - 0.02], [x1, doorH + 0.1, z1 + 0.06], BEAM);
  // the left bay stands open: dark inside, a machine nosing out; the right one is shut
  const inside = rgb('#1b1e22');
  b.quad([-3.3 - bay / 2, 0.08, z0 + 0.32], [-3.3 + bay / 2, 0.08, z0 + 0.32], [-3.3 + bay / 2, doorH, z0 + 0.32], [-3.3 - bay / 2, doorH, z0 + 0.32], inside, [0, 0, 1]);
  b.quad([-3.3 - bay / 2, 0.08, z0], [-3.3 - bay / 2, 0.08, z1 - 0.3], [-3.3 - bay / 2, doorH, z1 - 0.3], [-3.3 - bay / 2, doorH, z0], inside, [1, 0, 0]);
  b.quad([-3.3 + bay / 2, 0.08, z0], [-3.3 + bay / 2, 0.08, z1 - 0.3], [-3.3 + bay / 2, doorH, z1 - 0.3], [-3.3 + bay / 2, doorH, z0], inside, [-1, 0, 0]);
  b.quad([-3.3 - bay / 2, doorH, z0], [-3.3 + bay / 2, doorH, z0], [-3.3 + bay / 2, doorH, z1 - 0.3], [-3.3 - bay / 2, doorH, z1 - 0.3], inside, [0, -1, 0]);
  // a strip light inside
  b.box([-4.6, doorH - 0.12, -3.6], [-2.0, doorH - 0.04, -3.4], LAMP, LAMP, 0, 0.9);
  rollerDoor(b, 3.3 - bay / 2, 3.3 + bay / 2, 0.08, doorH, z1 - 0.12, rgb('#d9dcdf'), 0.3);
  monoRoof(b, x0, x1, z0, z1, hBack + 0.02, hFront + 0.02, ROOF[2], 0.7);
  // lamps over the doors
  for (const x of [-3.3, 3.3]) b.box([x - 0.3, doorH + 0.35, z1 + 0.02], [x + 0.3, doorH + 0.55, z1 + 0.3], LAMP, rgb('#3a3a3a'), 0, 1);
  sign(b, 0, doorH + 0.45, z1 + 0.06, 2.6, rgb('#c93a2b'), 0.5);
  // the machines
  b.push(at(-3.3, 0.08, -2.1, 0, 1));
  addSnowcat(b, false);
  b.pop();
  b.push(at(3.6, 0.08, 5.0, -0.5, 1));
  addSnowcat(b, false);
  b.pop();
  // fuel: a tank on a cradle and a pump
  b.surf = SURF.paint;
  b.wheel([-7.4, 1.25, 4.4], [0, 0, 1], 0.8, 1.6, 10, rgb('#e6e8ea'), rgb('#cfd3d6'));
  b.surf = SURF.steel;
  for (const z of [3.3, 5.5]) b.box([-8.1, 0, z - 0.1], [-6.7, 0.5, z + 0.1], DARK);
  b.surf = SURF.paint;
  b.box([-6.4, 0, 3.8], [-5.9, 1.5, 4.4], rgb('#c93a2b'), rgb('#c93a2b'), 0.4);
  // drums, and spare track belts stacked by the wall
  for (const [x, z, c] of [[7.2, 1.0, '#2f6f9a'], [7.9, 1.4, '#c79a3a'], [7.4, 1.9, '#2f6f9a']] as [number, number, string][]) {
    b.surf = SURF.paint;
    b.cylinder(x, z, 0, 0.95, 0.32, 0.32, 8, rgb(c), true, 0.5);
  }
  b.surf = SURF.plain;
  for (let k = 0; k < 4; k++) b.box([6.9, 0.02 + k * 0.2, -3.4], [8.2, 0.2 + k * 0.2, -1.0], scaleRgb(DARK, 0.9 + k * 0.06), scaleRgb(DARK, 1.2), k === 3 ? 0.6 : 0);
  b.surf = SURF.plain;
}

/** A lift workshop: a metal-clad hall with its door half open, a hoist with a chair hanging from it, spare wheels and a drum of cable. */
export function addWorkshop(b: MeshBuilder, _rnd: () => number): void {
  const clad = rgb('#6f8078');
  const cx = -1.4;
  const cz = -3.7;
  const w = 9.4;
  const d = 6.2;
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const zb = cz - d / 2;
  const zf = cz + d / 2;
  const wallTop = 4.4;
  const pitch = 0.3;
  const ridge = wallTop + (w / 2) * Math.tan(pitch);
  b.surf = SURF.concrete;
  b.box([x0 - 0.12, -2.5, zb - 0.12], [x1 + 0.12, 1.1, zf + 0.12], CONCRETE, CONCRETE, 0.5);
  b.surf = SURF.paint;
  b.box([x0, 1.1, zb], [x1, wallTop, zf], clad);
  for (const s of [-1, 1]) b.tri([x0, wallTop, s > 0 ? zf : zb], [x1, wallTop, s > 0 ? zf : zb], [cx, ridge, s > 0 ? zf : zb], clad, clad, scaleRgb(clad, 0.92), [0, 0, s]);
  // ribs of the cladding
  b.surf = SURF.plain;
  for (let k = 1; k < 12; k++) {
    const x = x0 + (w * k) / 12;
    if (Math.abs(x - cx) < 2.3) continue;
    b.box([x - 0.03, 1.1, zf], [x + 0.03, wallTop, zf + 0.03], scaleRgb(clad, 0.8));
  }
  b.push(at(cx, 0, cz));
  gableRoof(b, w, d, wallTop, pitch, 0.6, 0.5, ROOF[2]);
  b.pop();
  // the sliding door: one leaf pushed aside, light and a workbench inside
  const dw = 4.2;
  const dh = 3.6;
  b.surf = SURF.plain;
  b.quad([cx - dw / 2, 0.3, zf + 0.02], [cx, 0.3, zf + 0.02], [cx, dh, zf + 0.02], [cx - dw / 2, dh, zf + 0.02], rgb('#3a2c1e'), [0, 0, 1], 0, 0.75);
  b.box([cx - dw / 2 + 0.3, 0.3, zf + 0.03], [cx - 0.5, 1.15, zf + 0.06], rgb('#1b1e22'));
  b.surf = SURF.paint;
  b.box([cx, 0.3, zf + 0.05], [cx + dw / 2, dh, zf + 0.15], rgb('#4d6a80'));
  b.box([cx + dw / 2 - 0.2, 0.3, zf + 0.12], [cx + dw - 0.2, dh, zf + 0.22], rgb('#4d6a80'));
  b.surf = SURF.steel;
  b.box([cx - dw / 2 - 0.3, dh, zf + 0.02], [cx + dw + 0.1, dh + 0.14, zf + 0.26], DARK);
  // a row of windows high on the side, and a lamp over the door
  for (let c = 0; c < 3; c++) windowAt(b, x0, 2.6, zb + 1.2 + c * 1.9, -1, 0, 1.3, 1.0, 0.7, null);
  b.surf = SURF.plain;
  b.box([cx - 0.3, dh + 0.3, zf + 0.02], [cx + 0.3, dh + 0.5, zf + 0.3], LAMP, rgb('#3a3a3a'), 0, 1);
  sign(b, cx, ridge - 1.25, zf + 0.06, 3.0, rgb('#24303a'), 0.5);

  // the hoist: a beam out over the yard on an A-frame, and a four-seat chair hanging from it
  const hx = cx - 2.6;
  const hy = 4.1;
  const hz1 = zf + 5.2;
  b.surf = SURF.steel;
  const yellow = rgb('#e2a52c');
  b.box([hx - 0.12, hy - 0.16, zf - 0.3], [hx + 0.12, hy + 0.16, hz1 + 0.3], yellow, yellow, 0.4);
  for (const s of [-1, 1]) b.beam([hx + s * 1.5, 0, hz1], [hx, hy - 0.1, hz1], 0.1, yellow);
  b.beam([hx - 0.9, 1.6, hz1], [hx + 0.9, 1.6, hz1], 0.06, yellow);
  const kz = zf + 2.9;
  b.box([hx - 0.2, hy - 0.42, kz - 0.25], [hx + 0.2, hy - 0.16, kz + 0.25], DARK);
  b.beam([hx, hy - 0.42, kz], [hx, 3.1, kz], 0.025, DARK);
  // the chair: hanger, bail, seat and back, a footrest bar
  const grey = rgb('#aab2b8');
  b.beam([hx, 3.1, kz], [hx, 2.2, kz], 0.05, grey);
  b.beam([hx - 1.25, 2.2, kz], [hx + 1.25, 2.2, kz], 0.045, grey);
  for (const s of [-1, 1]) b.beam([hx + s * 1.25, 2.2, kz], [hx + s * 1.25, 0.95, kz], 0.04, grey);
  b.surf = SURF.paint;
  b.box([hx - 1.3, 0.9, kz - 0.05], [hx + 1.3, 1.0, kz + 0.5], rgb('#2f5f8a'), rgb('#2f5f8a'), 0.3);
  b.box([hx - 1.3, 1.0, kz - 0.1], [hx + 1.3, 1.65, kz - 0.02], rgb('#2f5f8a'));
  b.surf = SURF.steel;
  b.beam([hx - 1.25, 0.45, kz + 0.75], [hx + 1.25, 0.45, kz + 0.75], 0.03, grey);
  for (const s of [-1, 1]) b.beam([hx + s * 1.25, 0.95, kz + 0.45], [hx + s * 1.25, 0.45, kz + 0.75], 0.03, grey);

  // a lean-to store on the right
  const s0 = x1;
  const s1 = x1 + 2.7;
  b.surf = SURF.boards;
  b.box([s0, -1.5, zb + 0.8], [s1, 2.5, zf - 0.6], TIMBER[3], TIMBER[3]);
  b.push(M().makeTranslation(s0, 3.1, 0).multiply(M().makeRotationZ(-0.24)));
  b.surf = SURF.roof;
  b.box([-0.1, -0.2, zb + 0.5], [3.1, 0, zf - 0.3], scaleRgb(ROOF[0], 0.8), ROOF[0]);
  b.forceSnow = 2;
  b.box([0, 0, zb + 0.6], [3.0, 0.4, zf - 0.4], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  b.pop();
  windowAt(b, (s0 + s1) / 2, 1.0, zf - 0.6, 0, 1, 1.1, 1.0, 0.5, null);

  // spare sheave wheels leaning on the wall, a drum of cable, tower tubes on trestles
  const tyre = rgb('#2a2d31');
  for (let k = 0; k < 4; k++) {
    b.push(M().makeTranslation(x1 - 1.2 - k * 0.42, 0.62, zf + 0.5 + k * 0.05).multiply(M().makeRotationX(-0.28)));
    b.surf = SURF.plain;
    b.wheel([0, 0, 0], [0, 0, 1], 0.6, 0.09, 12, tyre, rgb('#4a4f55'));
    b.wheel([0, 0, 0.06], [0, 0, 1], 0.2, 0.06, 8, rgb('#e2622a'));
    b.pop();
  }
  b.surf = SURF.boards;
  for (const s of [-1, 1]) b.wheel([5.4 + s * 0.62, 1.15, 3.0], [1, 0, 0], 1.15, 0.08, 12, TIMBER[2], TIMBER[1]);
  b.surf = SURF.steel;
  b.wheel([5.4, 1.15, 3.0], [1, 0, 0], 0.78, 0.55, 12, rgb('#3b4046'));
  b.surf = SURF.paint;
  for (const [x, y] of [[-7.2, 0.75], [-6.5, 0.75], [-6.85, 1.33]] as [number, number][]) b.wheel([x, y, 1.6], [0, 0, 1], 0.33, 2.6, 8, rgb('#d9dcdf'), rgb('#9aa3aa'));
  b.surf = SURF.plain;
  for (const z of [-0.2, 3.4]) b.box([-7.7, 0, z - 0.1], [-6.0, 0.42, z + 0.1], BEAM, BEAM, 0.4);
  b.surf = SURF.plain;
}

/**
 * An avalanche post: the hut of the commission, a store for the charges dug into a bank, the
 * launcher on its pad, a weather mast, and the board that shows the day's danger.
 */
export function addBlast(b: MeshBuilder, _rnd: () => number): void {
  const ochre = rgb('#e6c15a');
  const black = rgb('#23262b');
  const x0 = -4.4;
  const x1 = 0.6;
  const z0 = -5.4;
  const z1 = -1.9;
  // the hut: ochre plaster under a roof in one plane, a black band at the foot
  b.surf = SURF.stone;
  b.box([x0 - 0.12, -2.5, z0 - 0.12], [x1 + 0.12, 0.7, z1 + 0.12], STONE, STONE, 0.7);
  b.surf = SURF.plaster;
  b.box([x0, 0.7, z0], [x1, 2.9, z1], ochre);
  slantWalls(b, x0, x1, z0, z1, 2.9, 3.7, 2.9, ochre);
  b.quad([x1, 2.9, z0], [x0, 2.9, z0], [x0, 3.7, z0], [x1, 3.7, z0], ochre, [0, 0, -1]);
  b.surf = SURF.paint;
  b.box([x0 - 0.03, 0.7, z0 - 0.03], [x1 + 0.03, 1.05, z1 + 0.03], black);
  monoRoof(b, x0, x1, z0, z1, 3.75, 2.95, ROOF[1], 0.55);
  b.surf = SURF.planks;
  b.quad([-1.0, 0.7, z1 + 0.04], [0.1, 0.7, z1 + 0.04], [0.1, 2.4, z1 + 0.04], [-1.0, 2.4, z1 + 0.04], scaleRgb(black, 1.5), [0, 0, 1]);
  b.surf = SURF.stone;
  b.box([-1.3, -1.5, z1], [0.4, 0.66, z1 + 0.9], scaleRgb(STONE, 0.92), STONE, 0.8);
  windowAt(b, -3.0, 1.3, z1, 0, 1, 1.3, 1.0, 0.8, null);
  windowAt(b, x0, 1.3, (z0 + z1) / 2, -1, 0, 1.2, 1.0, 0.6, null);
  b.surf = SURF.plain;
  b.box([0.2, 2.1, z1 + 0.04], [0.42, 2.45, z1 + 0.26], LAMP, rgb('#3a3a3a'), 0, 1);

  // the store for the charges: concrete, a steel door, banked over with earth and snow
  b.surf = SURF.concrete;
  b.box([1.9, -2.5, -5.6], [5.2, 1.9, -3.2], scaleRgb(CONCRETE, 0.9), CONCRETE, 1);
  b.surf = SURF.steel;
  b.quad([2.9, 0.1, -3.18], [4.2, 0.1, -3.18], [4.2, 1.6, -3.18], [2.9, 1.6, -3.18], scaleRgb(STEEL, 0.6), [0, 0, 1]);
  // (the sign every such door carries: an orange diamond)
  b.surf = SURF.paint;
  b.push(M().makeTranslation(3.55, 1.05, -3.15).multiply(M().makeRotationZ(Math.PI / 4)));
  b.box([-0.26, -0.26, 0], [0.26, 0.26, 0.03], SIGNAL, SIGNAL, 0, 0.3);
  b.pop();
  b.forceSnow = 2;
  b.box([1.7, 1.9, -5.8], [5.4, 2.5, -3.3], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;

  // the launcher: a tube on a turning mount, aimed up the mountain (to the back)
  b.surf = SURF.concrete;
  b.box([3.0, -1.5, -0.6], [5.6, 0.22, 2.0], scaleRgb(CONCRETE, 0.92), CONCRETE, 0.5);
  b.surf = SURF.steel;
  b.cylinder(4.3, 0.7, 0.22, 0.95, 0.5, 0.4, 8, black);
  b.box([3.85, 0.95, 0.45], [4.75, 1.3, 0.95], scaleRgb(STEEL, 0.7), scaleRgb(STEEL, 0.9));
  b.beam([4.3, 1.2, 1.3], [4.3, 3.5, -1.5], 0.2, scaleRgb(STEEL, 0.55), 0.3);
  b.beam([4.3, 3.35, -1.32], [4.3, 3.62, -1.65], 0.24, black, 0.3);
  for (const s of [-1, 1]) b.beam([4.3 + s * 0.3, 1.1, 0.7], [4.3 + s * 0.16, 2.0, -0.05], 0.05, STEEL);
  // crates of charges beside it
  b.surf = SURF.boards;
  b.box([5.0, 0.22, 1.1], [5.5, 0.6, 1.8], rgb('#7a6a4a'), rgb('#8a7a58'), 0.6);
  b.box([5.05, 0.6, 1.2], [5.45, 0.92, 1.7], rgb('#6f6044'), rgb('#84744f'), 0.6);

  // the weather mast: wind vane and cups, a box of instruments, and a snow stake at its foot
  b.surf = SURF.steel;
  b.cylinder(-6.0, -3.6, -0.6, 8.6, 0.09, 0.05, 6, STEEL);
  b.beam([-6.7, 7.9, -3.6], [-5.3, 7.9, -3.6], 0.035, STEEL);
  b.beam([-6.0, 6.4, -4.2], [-6.0, 6.4, -3.0], 0.03, STEEL);
  b.surf = SURF.plain;
  for (const x of [-6.7, -5.3]) b.box([x - 0.11, 7.9, -3.71], [x + 0.11, 8.12, -3.49], black);
  b.box([-6.05, 8.6, -3.9], [-5.95, 8.9, -3.3], SIGNAL, SIGNAL, 0, 0.2);
  b.surf = SURF.paint;
  b.box([-6.3, 2.2, -3.9], [-5.7, 2.9, -3.3], rgb('#f1eee6'), rgb('#f1eee6'), 0.5);
  for (let k = 0; k < 6; k++) b.box([-7.36, k * 0.5 - 0.3, -2.56], [-7.24, k * 0.5 + 0.2, -2.44], k % 2 ? rgb('#f1eee6') : rgb('#c8322c'));

  // the board by the way in: five squares, green to dark red, for the day's danger
  b.surf = SURF.steel;
  for (const x of [-3.4, -0.6]) b.cylinder(x, 1.6, -0.6, 2.9, 0.06, 0.06, 5, black);
  b.surf = SURF.paint;
  b.box([-3.6, 1.5, 1.54], [-0.4, 2.9, 1.66], rgb('#f1eee6'), rgb('#f1eee6'), 0.4);
  const scale = [rgb('#8fd16a'), rgb('#f2d83a'), rgb('#f29a2e'), rgb('#e2362e'), rgb('#7a1420')];
  scale.forEach((c, k) => b.box([-3.42 + k * 0.6, 1.72, 1.66], [-2.92 + k * 0.6, 2.22, 1.69], c, c, 0, 0.1));
  b.box([-3.42, 2.4, 1.66], [-0.58, 2.72, 1.69], black, black);
  flag(b, 1.6, 1.6, rgb('#f2d83a'));
  b.surf = SURF.plain;
}

/** A car park by the valley road: a cleared lot with rows of cars, a ticket hut, a bus at its stop and lamps. */
export function addParking(b: MeshBuilder, rnd: () => number): void {
  const tarmac = rgb('#3e4146');
  const hx = 21;
  const hz = 15;
  // the lot, ploughed: a skin of snow at most
  b.surf = SURF.concrete;
  b.box([-hx, -3, -hz], [hx, 0.1, hz], scaleRgb(tarmac, 0.8), tarmac, 0.12);
  // the bank the plough has pushed up on three sides
  b.forceSnow = 2;
  // (no higher than a snow volume sinks when it thaws, so that nothing of it is left in summer)
  b.box([-hx - 1.6, -1, -hz - 1.6], [hx + 1.6, 0.82, -hz], scaleRgb(SNOW, 0.86), SNOW);
  for (const s of [-1, 1]) b.box([s > 0 ? hx : -hx - 1.6, -1, -hz], [s > 0 ? hx + 1.6 : -hx, 0.72, hz * 0.55], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  // cars in three rows, with gaps where someone has left
  b.surf = SURF.plain;
  const paint = ['#b3382e', '#2f5d8a', '#d9d9d4', '#3a3d42', '#8a8f96', '#2f6b4f', '#c9a23a', '#6b2f3a', '#f0efe9', '#1f2a36'].map(rgb);
  const glass = rgb('#1c2530');
  const car = (x: number, z: number, turn: boolean): void => {
    const c = paint[Math.floor(rnd() * paint.length)];
    const long = 2.05 + rnd() * 0.25;
    const tall = rnd() < 0.3 ? 0.35 : 0;
    const w = 0.88;
    const bx = turn ? long : w;
    const bz = turn ? w : long;
    b.box([x - bx, 0.3, z - bz], [x + bx, 0.92 + tall * 0.3, z + bz], c, c, 0.2);
    b.box([x - bx * (turn ? 0.55 : 0.92), 0.92 + tall * 0.3, z - bz * (turn ? 0.92 : 0.55)], [x + bx * (turn ? 0.45 : 0.92), 1.48 + tall, z + bz * (turn ? 0.92 : 0.45)], glass, c, 0.75);
  };
  for (const row of [-10.4, -0.6, 9.2]) {
    for (let x = -hx + 2.4; x < hx - 2; x += 2.65) {
      // the middle row is two deep; the lane by the hut stays clear
      if (row > 5 && x > 7) continue;
      if (rnd() < 0.2) continue;
      car(x, row, false);
      if (row === -0.6 && rnd() < 0.8) car(x, row - 4.6, false);
    }
  }
  // the ski bus at its stop, by the front edge
  const bus = rgb('#e6b422');
  b.box([9, 0.45, 10.4], [19.6, 3.05, 13], bus, scaleRgb(bus, 0.9), 0.5);
  b.box([9.2, 1.5, 10.36], [19.4, 2.5, 10.4], glass);
  b.box([9.2, 1.5, 13], [19.4, 2.5, 13.04], glass);
  // ticket hut with a pitched roof, and the barrier beside it
  const timber = TIMBER[Math.floor(rnd() * TIMBER.length)];
  b.surf = SURF.boards;
  b.box([-3.4, 0.1, 11], [0.2, 2.6, 14.2], timber);
  b.surf = SURF.plain;
  b.box([-3.9, 2.6, 10.5], [0.7, 2.85, 14.7], scaleRgb(ROOF[1], 0.85), ROOF[1], 1);
  b.box([-2.6, 1.2, 10.94], [-0.6, 2.1, 11], rgb('#f6d98a'), rgb('#f6d98a'), 0, 0.9);
  b.box([1.2, 0.1, 12.2], [1.5, 1.2, 12.5], rgb('#d9d9d4'));
  b.box([1.5, 1.0, 12.28], [6.4, 1.14, 12.42], rgb('#c8372d'));
  // the blue sign on its post
  b.box([-6.2, 0.1, 13.2], [-6.05, 3.6, 13.35], rgb('#8a8f96'));
  b.box([-6.9, 2.6, 13.16], [-5.35, 4.1, 13.2], rgb('#1f5fae'), rgb('#1f5fae'), 0, 0.15);
  b.box([-6.5, 2.85, 13.12], [-6.25, 3.85, 13.17], rgb('#f4f4f0'));
  b.box([-6.5, 3.6, 13.12], [-5.8, 3.85, 13.17], rgb('#f4f4f0'));
  b.box([-6.5, 3.2, 13.12], [-5.8, 3.42, 13.17], rgb('#f4f4f0'));
  b.box([-5.95, 3.2, 13.12], [-5.75, 3.85, 13.17], rgb('#f4f4f0'));
  // lamps at the corners and down the middle
  for (const [x, z] of [[-hx + 1, -hz + 1], [hx - 1, -hz + 1], [-hx + 1, hz - 1], [hx - 1, hz - 1], [0, -5.4], [0, 5]] as [number, number][]) {
    b.box([x - 0.1, 0.1, z - 0.1], [x + 0.1, 6.2, z + 0.1], rgb('#5c6066'));
    b.box([x - 0.55, 6.2, z - 0.3], [x + 0.55, 6.4, z + 0.3], rgb('#5c6066'), rgb('#5c6066'), 0.6);
    b.box([x - 0.45, 6.12, z - 0.22], [x + 0.45, 6.2, z + 0.22], rgb('#ffe2a6'), rgb('#ffe2a6'), 0, 1);
  }
}
