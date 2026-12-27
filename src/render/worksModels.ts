import * as THREE from 'three/webgpu';
import { BEAM, FRAME, GLASS, ROOF, SNOW, STONE, TIMBER, addChalet, gableRoof, windowAt } from './buildings';
import { BENCH, DECK, STEEL } from './lodgeParts';
import { CONCRETE, DARK, ICE, LAMP, SIGNAL, WATER, at, bollard, bulbs, ellipse, fill, lamp, monoRoof, rollerDoor, sign, slantWalls, wallAlong } from './lodgeModels';
import { MeshBuilder, RGB, SURF, V3, rgb, scaleRgb } from './meshBuilder';

/**
 * The base-station set, the works that change what things cost, and the landmarks. Each is one
 * low-poly model in building units (metres over the building scale), front towards +z, standing
 * on a levelled pad as wide as the kind's radius.
 */

const BRIGHT = ['#e2622a', '#2f8fbf', '#e8b92e', '#c8402f', '#3aa06a', '#8a4fb0'].map(rgb);
const CREAM = rgb('#f4e9c8');
const GRAVEL = rgb('#8f8a80');
const M = () => new THREE.Matrix4();

/** A small timber hut with a gable roof and a lit window: w wide, d deep, walls h high. */
function cabin(b: MeshBuilder, x: number, z: number, w: number, d: number, h: number, ry: number, wall: RGB, roof: RGB): void {
  b.push(at(x, 0, z, ry));
  b.surf = SURF.stone;
  b.box([-w / 2 - 0.08, -1.8, -d / 2 - 0.08], [w / 2 + 0.08, 0.22, d / 2 + 0.08], STONE, STONE, 0.6);
  b.surf = SURF.boards;
  b.box([-w / 2, 0.22, -d / 2], [w / 2, h, d / 2], wall, scaleRgb(wall, 0.8));
  const ridge = h + (w / 2) * Math.tan(0.55);
  b.surf = SURF.planks;
  for (const s of [-1, 1]) b.tri([-w / 2, h, (s * d) / 2], [w / 2, h, (s * d) / 2], [0, ridge, (s * d) / 2], wall, wall, scaleRgb(wall, 0.9), [0, 0, s]);
  gableRoof(b, w, d, h, 0.55, 0.45, 0.35, roof);
  b.surf = SURF.planks;
  b.quad([-0.5, 0.22, d / 2 + 0.03], [0.4, 0.22, d / 2 + 0.03], [0.4, 2.1, d / 2 + 0.03], [-0.5, 2.1, d / 2 + 0.03], scaleRgb(wall, 0.62), [0, 0, 1]);
  if (w > 2.4) {
    b.surf = SURF.plain;
    b.box([w * 0.2, 1.0, d / 2], [w * 0.2 + 0.82, 1.82, d / 2 + 0.06], FRAME);
    b.surf = SURF.glass;
    b.quad([w * 0.2 + 0.08, 1.08, d / 2 + 0.07], [w * 0.2 + 0.74, 1.08, d / 2 + 0.07], [w * 0.2 + 0.74, 1.74, d / 2 + 0.07], [w * 0.2 + 0.08, 1.74, d / 2 + 0.07], GLASS, [0, 0, 1], 0, 0.7);
  }
  b.surf = SURF.plain;
  b.pop();
}

/** A rack of skis leaning in a row, from x0 to x1 along the plane z. */
function skiRack(b: MeshBuilder, x0: number, x1: number, z: number): void {
  b.surf = SURF.plain;
  b.box([x0, 0.07, z], [x1, 0.16, z + 0.16], BEAM);
  b.box([x0, 1.1, z], [x1, 1.2, z + 0.1], BEAM);
  for (const x of [x0 + 0.05, x1 - 0.05]) b.box([x - 0.06, 0.07, z], [x + 0.06, 1.2, z + 0.12], BEAM);
  b.surf = SURF.paint;
  const n = Math.max(2, Math.floor((x1 - x0 - 0.5) / 0.33));
  for (let k = 0; k < n; k++) b.beam([x0 + 0.3 + k * 0.33, 0.1, z + 0.32], [x0 + 0.3 + k * 0.33, 1.95, z + 0.1], 0.045, BRIGHT[k % BRIGHT.length]);
  b.surf = SURF.plain;
}

/** A bench with a back, w long, its seat facing local +z. */
function bench(b: MeshBuilder, x: number, z: number, ry: number, w: number): void {
  b.push(at(x, 0, z, ry));
  b.surf = SURF.boards;
  b.box([-w / 2, 0.46, -0.22], [w / 2, 0.53, 0.22], scaleRgb(BENCH, 0.8), BENCH, 0.4);
  b.box([-w / 2, 0.6, -0.26], [w / 2, 1.0, -0.2], BENCH);
  for (const s of [-1, 1]) b.box([s * (w / 2 - 0.15) - 0.05, 0, -0.24], [s * (w / 2 - 0.15) + 0.05, 1.0, -0.16], scaleRgb(BENCH, 0.7));
  for (const s of [-1, 1]) b.box([s * (w / 2 - 0.15) - 0.05, 0, 0.1], [s * (w / 2 - 0.15) + 0.05, 0.46, 0.18], scaleRgb(BENCH, 0.7));
  b.surf = SURF.plain;
  b.pop();
}

/** A board on two posts with a pale panel that glows a little at night, facing local +z. */
function board(b: MeshBuilder, x: number, z: number, ry: number, w: number, col: RGB, h = 2.3): void {
  b.push(at(x, 0, z, ry));
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.box([s * (w / 2 - 0.08) - 0.06, -0.6, -0.06], [s * (w / 2 - 0.08) + 0.06, h, 0.06], BEAM);
  b.surf = SURF.paint;
  b.box([-w / 2, h - 1.0, -0.05], [w / 2, h - 0.1, 0.05], col);
  b.box([-w / 2 + 0.15, h - 0.85, 0.05], [w / 2 - 0.15, h - 0.25, 0.08], CREAM, CREAM, 0, 0.5);
  b.surf = SURF.plain;
  b.pop();
}

/** A low fence of posts and two rails from p to q. */
function fence(b: MeshBuilder, p: [number, number], q: [number, number], h: number, col: RGB, caps: RGB[] | null = null): void {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const n = Math.max(1, Math.round(len / 1.5));
  b.surf = SURF.plain;
  for (let k = 0; k <= n; k++) {
    const x = p[0] + ((q[0] - p[0]) * k) / n;
    const z = p[1] + ((q[1] - p[1]) * k) / n;
    b.box([x - 0.055, -0.5, z - 0.055], [x + 0.055, h, z + 0.055], col);
    if (caps) b.box([x - 0.08, h, z - 0.08], [x + 0.08, h + 0.1, z + 0.08], caps[k % caps.length]);
  }
  for (const f of [0.45, 0.88]) b.beam([p[0], h * f, p[1]], [q[0], h * f, q[1]], 0.035, col, 0.4);
}

/** A half hoop standing across local x, r wide, made of straight pieces. */
function hoop(b: MeshBuilder, x: number, z: number, ry: number, r: number, col: RGB, thick = 0.07, y0 = 0): void {
  b.push(at(x, y0, z, ry));
  b.surf = SURF.paint;
  const n = 8;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI;
    const a1 = ((k + 1) / n) * Math.PI;
    b.beam([Math.cos(a0) * r, Math.sin(a0) * r, 0], [Math.cos(a1) * r, Math.sin(a1) * r, 0], thick, col);
  }
  b.surf = SURF.plain;
  b.pop();
}

/** A line of pennants sagging between two points. */
function bunting(b: MeshBuilder, p: V3, q: V3, n: number, sag = 0.4): void {
  const pt = (t: number): V3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t - Math.sin(t * Math.PI) * sag, p[2] + (q[2] - p[2]) * t];
  b.surf = SURF.plain;
  for (let k = 0; k < n; k++) b.beam(pt(k / n), pt((k + 1) / n), 0.015, DARK);
  b.surf = SURF.paint;
  const l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
  const nx = (q[2] - p[2]) / l;
  const nz = -(q[0] - p[0]) / l;
  for (let k = 0; k < n; k++) {
    const a = pt((k + 0.2) / n);
    const c = pt((k + 0.8) / n);
    const m: V3 = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - 0.34, (a[2] + c[2]) / 2];
    const col = BRIGHT[k % BRIGHT.length];
    b.tri(a, c, m, col, col, col, [nx, 0, nz]);
    b.tri(c, a, m, col, col, col, [-nx, 0, -nz]);
  }
  b.surf = SURF.plain;
}

/** An animal cut out of board and painted, standing on a foot: a bear, a hare or a penguin. */
function figure(b: MeshBuilder, x: number, z: number, ry: number, which: number): void {
  b.push(at(x, 0, z, ry));
  b.surf = SURF.paint;
  const t = 0.05;
  if (which === 0) {
    const brown = rgb('#8a5a35');
    b.box([-0.5, 0.1, -t], [0.5, 1.25, t], brown);
    b.box([-0.36, 1.25, -t], [0.36, 1.85, t], brown);
    for (const s of [-1, 1]) b.box([s * 0.34 - 0.13, 1.8, -t], [s * 0.34 + 0.13, 2.04, t], brown);
    b.box([-0.3, 0.3, t], [0.3, 1.0, t + 0.02], rgb('#e3c9a0'));
    b.box([-0.14, 1.38, t], [0.14, 1.58, t + 0.02], rgb('#e3c9a0'));
    b.box([-0.05, 1.5, t + 0.02], [0.05, 1.58, t + 0.04], DARK);
    for (const s of [-1, 1]) b.box([s * 0.17 - 0.04, 1.64, t], [s * 0.17 + 0.04, 1.72, t + 0.02], DARK);
    // a scarf
    b.box([-0.4, 1.17, -t - 0.01], [0.4, 1.31, t + 0.03], BRIGHT[3]);
  } else if (which === 1) {
    const white = rgb('#f1ece2');
    b.box([-0.36, 0.1, -t], [0.36, 1.05, t], white);
    b.box([-0.28, 1.05, -t], [0.28, 1.55, t], white);
    for (const s of [-1, 1]) b.box([s * 0.15 - 0.08, 1.5, -t], [s * 0.15 + 0.08, 2.3, t], white);
    for (const s of [-1, 1]) b.box([s * 0.15 - 0.035, 1.6, t], [s * 0.15 + 0.035, 2.2, t + 0.02], rgb('#e9a7a0'));
    for (const s of [-1, 1]) b.box([s * 0.12 - 0.035, 1.3, t], [s * 0.12 + 0.035, 1.38, t + 0.02], DARK);
    b.box([-0.04, 1.18, t], [0.04, 1.25, t + 0.02], rgb('#e9a7a0'));
    b.box([-0.3, 0.96, -t - 0.01], [0.3, 1.1, t + 0.03], BRIGHT[1]);
  } else {
    const coat = rgb('#27303a');
    b.box([-0.4, 0.1, -t], [0.4, 1.35, t], coat);
    b.box([-0.3, 1.35, -t], [0.3, 1.8, t], coat);
    b.box([-0.26, 0.2, t], [0.26, 1.2, t + 0.02], rgb('#f1ece2'));
    b.box([-0.1, 1.44, t], [0.1, 1.52, t + 0.06], rgb('#e8a22e'));
    for (const s of [-1, 1]) b.box([s * 0.13 - 0.035, 1.58, t], [s * 0.13 + 0.035, 1.66, t + 0.02], rgb('#f1ece2'));
    for (const s of [-1, 1]) b.box([s * 0.2 - 0.14, 0.02, -t], [s * 0.2 + 0.14, 0.1, 0.25], rgb('#e8a22e'));
    b.box([-0.32, 1.76, -t - 0.01], [0.32, 1.98, t + 0.03], BRIGHT[0]);
  }
  b.surf = SURF.plain;
  b.box([-0.3, 0, -0.2], [0.3, 0.1, 0.2], BEAM);
  b.pop();
}

/** A torch on a post: its flame glows after dusk. */
function torch(b: MeshBuilder, x: number, z: number, h = 1.5): void {
  b.surf = SURF.plain;
  b.box([x - 0.045, -0.4, z - 0.045], [x + 0.045, h, z + 0.045], BEAM);
  b.surf = SURF.steel;
  b.cylinder(x, z, h, h + 0.16, 0.07, 0.13, 6, DARK);
  b.surf = SURF.plain;
  b.cylinder(x, z, h + 0.16, h + 0.48, 0.1, 0.02, 5, rgb('#ffb347'));
  b.forceGlow = 1;
  b.cylinder(x, z, h + 0.17, h + 0.44, 0.085, 0.02, 5, rgb('#ffcf7a'));
  b.forceGlow = null;
}

// ───────────────────────────── the base station ─────────────────────────────

/** A ticket hall: glass and timber under one rising roof, three hatches under a canopy, lockers along the side. */
export function addTickets(b: MeshBuilder, rnd: () => number): void {
  const timber = TIMBER[1 + Math.floor(rnd() * 2)];
  const x0 = -5.2;
  const x1 = 5.2;
  const z0 = -6.4;
  const z1 = -0.8;
  const hB = 3.3;
  const hF = 4.5;
  const xg = -1.3;
  b.surf = SURF.stone;
  b.box([x0 - 0.15, -2.5, z0 - 0.15], [x1 + 0.15, 0.5, z1 + 0.15], STONE, STONE, 0.6);
  b.surf = SURF.boards;
  b.box([x0, 0.5, z0], [x1, hB, z0 + 0.25], timber);
  slantWalls(b, x0, x1, z0, z1, 0.5, hB, hF, timber);
  b.box([xg, 0.5, z1 - 0.25], [x1, hF, z1], timber);
  // the left of the front is glass, with the doors into the hall
  b.surf = SURF.glass;
  b.quad([x0, 0.5, z1 - 0.06], [xg, 0.5, z1 - 0.06], [xg, hF, z1 - 0.06], [x0, hF, z1 - 0.06], scaleRgb(GLASS, 1.3), [0, 0, 1], 0, 0.6);
  b.surf = SURF.plain;
  for (let k = 0; k <= 3; k++) {
    const x = x0 + ((xg - x0) * k) / 3;
    b.box([x - 0.08, 0.5, z1 - 0.12], [x + 0.08, hF, z1 + 0.04], FRAME);
  }
  b.box([x0, 2.8, z1 - 0.12], [xg, 2.94, z1 + 0.04], FRAME);
  b.box([x0, 0.5, z1 - 0.12], [xg, 0.62, z1 + 0.04], FRAME);
  // three hatches, each with its counter and its lamp
  for (let k = 0; k < 3; k++) {
    const x = -0.75 + k * 1.95;
    b.surf = SURF.plain;
    b.box([x - 0.1, 1.32, z1 + 0.005], [x + 1.4, 2.72, z1 + 0.05], FRAME);
    b.surf = SURF.glass;
    b.quad([x, 1.45, z1 + 0.06], [x + 1.3, 1.45, z1 + 0.06], [x + 1.3, 2.6, z1 + 0.06], [x, 2.6, z1 + 0.06], rgb('#3a2a1c'), [0, 0, 1], 0, 0.9);
    b.surf = SURF.plain;
    b.box([x - 0.12, 1.3, z1], [x + 1.42, 1.42, z1 + 0.4], BEAM, scaleRgb(BENCH, 1.05), 0.2);
    b.box([x + 0.5, 2.84, z1 + 0.02], [x + 0.8, 3.0, z1 + 0.2], LAMP, rgb('#3a3a3a'), 0, 1);
  }
  // the canopy over them on two posts, and the price board beside the last hatch
  b.surf = SURF.roof;
  b.box([xg - 0.2, 3.2, z1], [x1 + 0.3, 3.36, z1 + 2.2], scaleRgb(ROOF[2], 0.8), ROOF[2]);
  b.forceSnow = 2;
  b.box([xg - 0.1, 3.36, z1 + 0.1], [x1 + 0.2, 3.72, z1 + 2.1], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  b.surf = SURF.plain;
  for (const x of [xg + 0.1, x1 + 0.05]) b.box([x - 0.1, 0, z1 + 1.95], [x + 0.1, 3.2, z1 + 2.15], BEAM);
  monoRoof(b, x0, x1, z0, z1, hB, hF, ROOF[2], 0.7);
  sign(b, 2.0, hF - 0.95, z1 + 0.04, 4.6, rgb('#2f6f9a'), 0.7);
  // rails that make three lanes to the hatches
  b.surf = SURF.steel;
  for (let k = 0; k <= 3; k++) {
    const x = -0.95 + k * 1.95;
    for (const z of [z1 + 2.6, z1 + 4.4]) b.box([x - 0.04, 0, z - 0.04], [x + 0.04, 1.0, z + 0.04], STEEL);
    b.beam([x, 0.95, z1 + 2.6], [x, 0.95, z1 + 4.4], 0.035, STEEL);
  }
  // the lockers: a bank of coloured doors under a lean-to along the left wall
  b.surf = SURF.stone;
  b.box([x0 - 1.5, -2, -5.9], [x0, 0.3, -1.3], STONE, STONE, 0.6);
  b.surf = SURF.paint;
  b.box([x0 - 0.75, 0.3, -5.7], [x0, 2.5, -1.5], rgb('#3b444c'));
  for (let c = 0; c < 6; c++) {
    for (let r = 0; r < 3; r++) {
      const col = (c + r) % 3 === 0 ? BRIGHT[0] : (c + r) % 3 === 1 ? BRIGHT[1] : rgb('#d9dde0');
      const z = -5.6 + c * 0.68;
      b.quad([x0 - 0.77, 0.42 + r * 0.68, z + 0.6], [x0 - 0.77, 0.42 + r * 0.68, z], [x0 - 0.77, 1.02 + r * 0.68, z], [x0 - 0.77, 1.02 + r * 0.68, z + 0.6], col, [-1, 0, 0]);
    }
  }
  b.surf = SURF.roof;
  b.push(M().makeTranslation(x0, 3.0, 0).multiply(M().makeRotationZ(0.2)));
  b.box([-1.9, 0, -6.0], [0, 0.14, -1.2], scaleRgb(ROOF[2], 0.8), ROOF[2]);
  b.forceSnow = 2;
  b.box([-1.8, 0.14, -5.9], [-0.05, 0.5, -1.3], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  b.pop();
  b.surf = SURF.plain;
  for (const z of [-5.85, -1.35]) b.box([x0 - 1.75, 0, z - 0.07], [x0 - 1.6, 2.65, z + 0.07], BEAM);
  // the map of the mountain on a board, benches to put boots on at, a rack, lamps
  b.push(at(-6.2, 0, 3.6, 0.5));
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.box([s * 1.5 - 0.07, -0.6, -0.07], [s * 1.5 + 0.07, 2.9, 0.07], BEAM);
  b.surf = SURF.paint;
  b.box([-1.7, 1.0, -0.06], [1.7, 2.9, 0.06], rgb('#2f5f8a'));
  b.box([-1.55, 1.12, 0.06], [1.55, 2.78, 0.09], rgb('#dfe9ef'), rgb('#dfe9ef'), 0, 0.35);
  b.tri([-1.4, 1.2, 0.1], [-0.2, 1.2, 0.1], [-0.8, 2.3, 0.1], rgb('#9fb3c2'), rgb('#9fb3c2'), rgb('#f4f7fa'), [0, 0, 1]);
  b.tri([-0.5, 1.2, 0.1], [1.4, 1.2, 0.1], [0.5, 2.6, 0.1], rgb('#8ea3b4'), rgb('#8ea3b4'), rgb('#f4f7fa'), [0, 0, 1]);
  b.beam([-0.7, 2.1, 0.12], [-0.2, 1.3, 0.12], 0.025, BRIGHT[1]);
  b.beam([0.5, 2.4, 0.12], [0.1, 1.3, 0.12], 0.025, BRIGHT[3]);
  b.beam([0.6, 2.3, 0.12], [1.1, 1.3, 0.12], 0.025, DARK);
  b.forceSnow = 2;
  b.surf = SURF.plain;
  b.box([-1.75, 2.9, -0.1], [1.75, 3.12, 0.1], SNOW);
  b.forceSnow = null;
  b.pop();
  bench(b, -3.4, 1.7, 0, 2.6);
  bench(b, -3.4, 3.4, Math.PI, 2.6);
  skiRack(b, 3.6, 6.2, 3.4);
  lamp(b, -6.6, 0.6, 3.3);
  lamp(b, 6.2, 1.2, 3.3);
  b.surf = SURF.plain;
}

/** A children's area: a fenced meadow of snow with a carousel, hoops to ski through, painted animals and a warming hut. */
export function addKinder(b: MeshBuilder, rnd: () => number): void {
  const hx = 8.6;
  const z0 = -7.4;
  const z1 = 8.2;
  const posts = [BRIGHT[0], BRIGHT[2], BRIGHT[1], BRIGHT[4]];
  const wood = rgb('#b98d5e');
  fence(b, [-hx, z0], [hx, z0], 0.85, wood, posts);
  fence(b, [-hx, z0], [-hx, z1], 0.85, wood, posts);
  fence(b, [hx, z0], [hx, z1], 0.85, wood, posts);
  fence(b, [-hx, z1], [-1.7, z1], 0.85, wood, posts);
  fence(b, [1.7, z1], [hx, z1], 0.85, wood, posts);
  // the way in: three hoops one inside the other, and the name over them
  hoop(b, 0, z1, 0, 1.75, BRIGHT[3], 0.09);
  hoop(b, 0, z1, 0, 1.55, BRIGHT[2], 0.09);
  hoop(b, 0, z1, 0, 1.35, BRIGHT[1], 0.09);
  b.surf = SURF.paint;
  b.box([-1.5, 1.95, z1 - 0.06], [1.5, 2.6, z1 + 0.06], rgb('#f4e9c8'));
  for (let k = 0; k < 5; k++) b.box([-1.2 + k * 0.52, 2.1, z1 + 0.06], [-0.84 + k * 0.52, 2.46, z1 + 0.09], BRIGHT[k]);
  // the warming hut, and a tent beside it
  cabin(b, -5.2, -4.9, 4.4, 3.2, 2.3, 0.12, TIMBER[2], ROOF[1]);
  const tx = -1.2;
  const tz = -5.4;
  b.surf = SURF.paint;
  b.cylinder(tx, tz, 0, 2.9, 1.5, 0.07, 7, BRIGHT[0], true, 0.5);
  b.tri([tx - 0.5, 0, tz + 1.42], [tx + 0.5, 0, tz + 1.42], [tx, 1.5, tz + 0.72], DARK, DARK, DARK, [0, 0.4, 1]);
  b.surf = SURF.plain;
  for (let k = 0; k < 3; k++) b.beam([tx, 2.75, tz], [tx + Math.sin(k * 2.1) * 0.5, 3.35, tz + Math.cos(k * 2.1) * 0.5], 0.03, BEAM);
  // the carousel: arms round a post, a rope and a handle on each
  const cx = 4.0;
  const cz = -2.6;
  b.surf = SURF.steel;
  b.cylinder(cx, cz, 0, 2.7, 0.14, 0.1, 8, STEEL);
  b.surf = SURF.paint;
  b.wheel([cx, 2.75, cz], [0, 1, 0], 0.5, 0.2, 10, BRIGHT[3], BRIGHT[2]);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    const ex = cx + Math.sin(a) * 3.0;
    const ez = cz + Math.cos(a) * 3.0;
    b.surf = SURF.steel;
    b.beam([cx, 2.7, cz], [ex, 2.45, ez], 0.045, STEEL);
    b.surf = SURF.plain;
    b.beam([ex, 2.45, ez], [ex, 1.15, ez], 0.02, rgb('#d8c9a0'));
    b.surf = SURF.paint;
    b.box([ex - 0.2, 1.08, ez - 0.04], [ex + 0.2, 1.16, ez + 0.04], BRIGHT[k % BRIGHT.length]);
  }
  // hoops to ski through, down the middle
  hoop(b, -2.6, 3.9, 0.25, 1.05, BRIGHT[4]);
  hoop(b, -0.2, 1.4, -0.2, 1.05, BRIGHT[0]);
  hoop(b, -2.9, -1.0, 0.15, 1.05, BRIGHT[5]);
  // painted animals, and toadstools to turn round
  figure(b, -6.9, 2.4, 0.5, 0);
  figure(b, 6.9, 4.6, -0.6, 1);
  figure(b, 7.0, -5.8, -0.4, 2);
  figure(b, 1.9, 5.6, 0.1, 1);
  for (const [x, z] of [[2.4, 2.6], [4.6, 1.5], [6.4, 2.9], [-5.6, 5.9]] as [number, number][]) {
    b.surf = SURF.paint;
    b.cylinder(x, z, 0, 0.6, 0.13, 0.11, 6, rgb('#f1ece2'));
    b.cylinder(x, z, 0.6, 0.95, 0.42, 0.1, 8, BRIGHT[3], true, 0.3);
  }
  // waves of snow to ride over (they go with the snow)
  b.forceSnow = 2;
  b.surf = SURF.plain;
  for (let k = 0; k < 4; k++) b.cylinder(-6.0 + k * 0.2, -0.6 + k * 1.9 - 2.0, 0, 0.45, 1.2, 0.5, 8, scaleRgb(SNOW, 0.9), true);
  b.forceSnow = null;
  // pennants from the hut across to poles at the corners, a lamp, a bench for the parents
  const poles: [number, number][] = [[-hx + 0.4, z1 - 0.4], [hx - 0.4, z1 - 0.4], [hx - 0.4, z0 + 0.4]];
  b.surf = SURF.steel;
  for (const [x, z] of poles) b.cylinder(x, z, 0, 3.7, 0.06, 0.045, 5, rgb('#d9dde0'));
  bunting(b, [poles[0][0], 3.6, poles[0][1]], [poles[1][0], 3.6, poles[1][1]], 14, 0.7);
  bunting(b, [poles[1][0], 3.6, poles[1][1]], [poles[2][0], 3.6, poles[2][1]], 13, 0.7);
  bunting(b, [cx, 2.95, cz], [poles[2][0], 3.6, poles[2][1]], 6, 0.3);
  lamp(b, hx - 0.5, 1.0, 3.2);
  bench(b, 6.6, 6.9, Math.PI + 0.2, 2.2);
  figure(b, -1.6, -2.9, 0.9, Math.floor(rnd() * 3));
  b.surf = SURF.plain;
}

/** Where the ski school meets: a round sign on a mast, a booth, and a pole with a pennant for each class. */
export function addMeeting(b: MeshBuilder, _rnd: () => number): void {
  const red = rgb('#c8402f');
  // the mast and its sign, seen from far up the run
  b.surf = SURF.concrete;
  b.box([-0.45, -1.5, -2.65], [0.45, 0.2, -1.75], CONCRETE, CONCRETE, 0.6);
  b.surf = SURF.steel;
  b.cylinder(0, -2.2, 0.2, 5.6, 0.11, 0.08, 6, rgb('#d9dde0'));
  b.surf = SURF.paint;
  b.wheel([0, 4.6, -2.2], [0, 0, 1], 1.05, 0.14, 14, red, rgb('#f4f1ea'));
  b.wheel([0, 4.6, -2.2], [0, 0, 1], 0.36, 0.2, 10, red);
  b.surf = SURF.plain;
  b.box([-0.16, 5.6, -2.36], [0.16, 5.9, -2.04], LAMP, rgb('#3a3a3a'), 0.6, 1);
  // the school's booth
  cabin(b, -3.1, -2.7, 2.8, 2.3, 2.25, 0.3, red, ROOF[2]);
  // a pole for each class, its pennant and its number
  for (let k = 0; k < 5; k++) {
    const x = -3.6 + k * 1.8;
    const z = 1.6 + Math.abs(k - 2) * 0.5;
    const col = BRIGHT[k];
    b.surf = SURF.steel;
    b.cylinder(x, z, -0.4, 2.9, 0.045, 0.035, 5, rgb('#d9dde0'));
    b.surf = SURF.paint;
    b.tri([x + 0.04, 2.85, z], [x + 0.04, 2.25, z], [x + 0.95, 2.55, z], col, col, col, [0, 0, 1]);
    b.tri([x + 0.04, 2.25, z], [x + 0.04, 2.85, z], [x + 0.95, 2.55, z], col, col, col, [0, 0, -1]);
    b.wheel([x, 1.85, z + 0.06], [0, 0, 1], 0.26, 0.05, 10, rgb('#f4f1ea'), col);
  }
  // a rope along the back to gather behind, a bench, a rack
  b.surf = SURF.plain;
  for (const x of [1.4, 3.0, 4.6]) b.box([x - 0.05, -0.4, -3.4], [x + 0.05, 1.0, -3.3], BEAM);
  b.beam([1.4, 0.92, -3.35], [4.6, 0.92, -3.35], 0.03, rgb('#d8c9a0'));
  bench(b, 3.0, -2.5, 0, 2.4);
  skiRack(b, 2.0, 4.4, -0.7);
  b.surf = SURF.plain;
}

// ───────────────────────────── the works ─────────────────────────────

/** A snowmaking reservoir: a pond held by a ring of bank, a pump house, a jetty to swim from in summer. */
export function addReservoir(b: MeshBuilder, _rnd: () => number): void {
  const cz = -0.8;
  const rx = 12.6;
  const rz = 10.0;
  const n = 30;
  const ring = (d: number): [number, number][] => ellipse(0, cz, rx + d, rz + d, n);
  const water = ring(0);
  const inner = ring(1.5);
  const crest = ring(2.9);
  const foot = ring(7.4);
  const yw = 0.62;
  const yc = 1.2;
  const bank = scaleRgb(GRAVEL, 0.92);
  const out = (p: [number, number]): V3 => [p[0], 0.5, p[1] - cz];
  // the water: white under snow and ice in winter
  b.surf = SURF.water;
  fill(b, water, yw, scaleRgb(WATER, 0.82), 0.92);
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    // the lining down into the water, the path round the crest, the bank down to the ground outside
    b.surf = SURF.stone;
    b.quad([water[k][0], yw - 0.5, water[k][1]], [water[j][0], yw - 0.5, water[j][1]], [inner[j][0], yc, inner[j][1]], [inner[k][0], yc, inner[k][1]], scaleRgb(bank, 0.86), [-water[k][0], 1.2, -(water[k][1] - cz)], 0.5);
    b.surf = SURF.concrete;
    b.quad([inner[k][0], yc, inner[k][1]], [inner[j][0], yc, inner[j][1]], [crest[j][0], yc, crest[j][1]], [crest[k][0], yc, crest[k][1]], GRAVEL, [0, 1, 0], 0.9);
    b.surf = SURF.stone;
    b.quad([crest[k][0], yc, crest[k][1]], [crest[j][0], yc, crest[j][1]], [foot[j][0], -3.2, foot[j][1]], [foot[k][0], -3.2, foot[k][1]], bank, out(crest[k]), 0.85);
  }
  // a fence round the crest, open at the jetty
  b.surf = SURF.steel;
  const rail = ring(2.7);
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    const gap = rail[k][1] > cz + rz + 1.2 && Math.abs(rail[k][0]) < 3.2;
    b.box([rail[k][0] - 0.04, yc, rail[k][1] - 0.04], [rail[k][0] + 0.04, yc + 0.95, rail[k][1] + 0.04], rgb('#6d7780'));
    if (gap && rail[j][1] > cz + rz + 1.2 && Math.abs(rail[j][0]) < 3.2) continue;
    for (const f of [0.5, 0.92]) b.beam([rail[k][0], yc + f, rail[k][1]], [rail[j][0], yc + f, rail[j][1]], 0.018, rgb('#6d7780'));
  }
  // the pump house on the crest at the back, its pipe down the bank and a wheel to shut it
  const px = 7.6;
  const pz = cz - rz - 1.9 + 3.6;
  b.push(at(px, yc, pz - 1.2, -0.5));
  b.surf = SURF.concrete;
  b.box([-1.5, -3, -1.2], [1.5, 2.5, 1.2], CONCRETE, CONCRETE);
  b.surf = SURF.roof;
  b.box([-1.7, 2.5, -1.4], [1.7, 2.68, 1.4], scaleRgb(ROOF[2], 0.8), ROOF[2]);
  b.forceSnow = 2;
  b.box([-1.6, 2.68, -1.3], [1.6, 3.06, 1.3], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  b.surf = SURF.paint;
  b.quad([-0.5, 0, 1.22], [0.5, 0, 1.22], [0.5, 2.0, 1.22], [-0.5, 2.0, 1.22], rgb('#2f6f9a'), [0, 0, 1]);
  b.surf = SURF.plain;
  b.box([0.75, 1.7, 1.2], [1.05, 1.95, 1.4], LAMP, rgb('#3a3a3a'), 0, 1);
  b.surf = SURF.steel;
  b.beam([-1.5, 0.5, 0], [-3.2, 0.5, 0], 0.2, rgb('#2f6f9a'));
  b.beam([-3.2, 0.5, 0], [-6.4, -2.4, 0.4], 0.2, rgb('#2f6f9a'));
  b.surf = SURF.paint;
  b.wheel([-2.4, 0.95, 0], [0, 1, 0], 0.36, 0.06, 10, BRIGHT[2], DARK);
  b.surf = SURF.steel;
  b.cylinder(-2.4, 0, 0.5, 0.95, 0.04, 0.04, 5, DARK);
  b.pop();
  // the intake: a concrete shaft standing in the water, reached by a gangway
  b.surf = SURF.concrete;
  b.cylinder(-6.4, cz - 4.6, -0.5, 1.9, 0.8, 0.8, 8, CONCRETE, true, 0.6);
  b.surf = SURF.steel;
  b.cylinder(-6.4, cz - 4.6, 1.9, 2.3, 0.3, 0.3, 6, DARK, true);
  b.beam([-6.4, 1.75, cz - 4.6], [-10.2, yc + 0.08, cz - 6.6], 0.12, rgb('#6d7780'));
  for (const s of [-1, 1]) b.beam([-6.4 + s * 0.2, 2.5, cz - 4.6 + s * 0.4], [-10.2 + s * 0.2, yc + 0.9, cz - 6.6 + s * 0.4], 0.02, rgb('#6d7780'));
  // the jetty at the front, a ladder into the water, a ring on a post
  b.surf = SURF.boards;
  const jz = cz + rz;
  b.box([-1.0, yc - 0.1, jz - 3.6], [1.0, yc + 0.06, jz + 2.9], scaleRgb(DECK, 0.75), DECK, 0.5);
  b.surf = SURF.plain;
  for (const z of [jz - 3.4, jz - 1.4]) for (const s of [-1, 1]) b.box([s * 0.9 - 0.07, -0.6, z - 0.07], [s * 0.9 + 0.07, yc - 0.1, z + 0.07], scaleRgb(DECK, 0.6));
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    b.beam([s * 0.3 + 0.6, yw - 0.5, jz - 3.7], [s * 0.3 + 0.6, yc + 0.9, jz - 3.7], 0.03, rgb('#d9dde0'));
    b.beam([s * 0.3 + 0.6, yc + 0.9, jz - 3.7], [s * 0.3 + 0.6, yc + 0.9, jz - 3.2], 0.03, rgb('#d9dde0'));
  }
  for (let k = 0; k < 3; k++) b.beam([0.3, yw + 0.1 + k * 0.3, jz - 3.7], [0.9, yw + 0.1 + k * 0.3, jz - 3.7], 0.022, rgb('#d9dde0'));
  b.surf = SURF.plain;
  b.box([2.3, yc, jz + 2.2], [2.42, yc + 1.5, jz + 2.32], BEAM);
  b.surf = SURF.paint;
  b.wheel([2.36, yc + 1.25, jz + 2.42], [0, 0, 1], 0.34, 0.1, 12, SIGNAL, rgb('#f4f1ea'));
  bench(b, -2.6, jz + 2.2, Math.PI, 2.0);
  board(b, 4.4, cz + rz + 7.2, 0.3, 1.6, rgb('#2f6f9a'), 2.1);
  bollard(b, -1.3, jz + 2.7, yc);
  bollard(b, 1.3, jz + 2.7, yc);
  b.surf = SURF.plain;
}

/** A snow depot: last winter's snow heaped up and kept under a pale fleece through the summer. */
export function addDepot(b: MeshBuilder, _rnd: () => number): void {
  const fleece = rgb('#dfe3e1');
  const x0 = -7.2;
  const x1 = 6.4;
  const z0 = -5.6;
  const z1 = 2.0;
  const rz = -1.8;
  const h = 3.5;
  const ra = -4.4;
  const rb = 3.4;
  // the heap: long slopes front and back, a hipped end, and the working face cut open at the other
  b.surf = SURF.paint;
  b.quad([x0, -0.4, z1], [x1, -0.4, z1], [rb, h, rz], [ra, h, rz], fleece, [0, 1, 0.9], 0.75);
  b.quad([x1, -0.4, z0], [x0, -0.4, z0], [ra, h, rz], [rb, h, rz], scaleRgb(fleece, 0.92), [0, 1, -0.9], 0.75);
  b.tri([x0, -0.4, z0], [x0, -0.4, z1], [ra, h, rz], scaleRgb(fleece, 0.96), scaleRgb(fleece, 0.96), fleece, [-1, 0.8, 0], 0.75, 0.75, 0.75);
  b.surf = SURF.plain;
  const face = rgb('#eef3f7');
  b.tri([x1, -0.4, z1], [x1, -0.4, z0], [rb, h, rz], scaleRgb(face, 0.9), scaleRgb(face, 0.84), face, [1, 0.25, 0], 0.3, 0.3, 0.6);
  // straps over it, and sandbags along its foot
  b.surf = SURF.plain;
  for (let k = 0; k < 6; k++) {
    const t = (k + 0.5) / 6;
    const xr = ra + (rb - ra) * t;
    const xf = x0 + (x1 - x0) * (0.06 + 0.88 * t);
    b.beam([xf, -0.2, z1 + 0.05], [xr, h + 0.06, rz], 0.03, rgb('#3b444c'));
    b.beam([xf, -0.2, z0 - 0.05], [xr, h + 0.06, rz], 0.03, rgb('#3b444c'));
  }
  b.surf = SURF.paint;
  const sand = rgb('#c9b587');
  for (let k = 0; k < 9; k++) {
    const x = x0 + 0.5 + k * 1.45;
    b.box([x, 0, z1 + 0.05], [x + 0.75, 0.22, z1 + 0.45], scaleRgb(sand, 0.85), sand, 0.6);
  }
  // sawdust shovelled against the open face, a roll of spare fleece
  b.surf = SURF.plain;
  const dust = rgb('#b08a58');
  b.quad([x1 - 0.2, 0, z0 + 1.2], [x1 + 1.5, 0, z0 + 1.6], [x1 + 1.5, 0, z1 - 1.6], [x1 - 0.2, 0.9, z1 - 1.6], dust, [0.5, 1, 0], 0.3);
  b.cylinder(x1 + 1.2, -2.6, 0, 0.9, 1.1, 0.25, 7, dust, true, 0.4);
  b.surf = SURF.paint;
  b.push(at(-3.4, 0.42, 3.9, 0.2));
  b.wheel([0, 0, 0], [1, 0, 0], 0.42, 3.0, 10, fleece, scaleRgb(fleece, 0.7));
  b.pop();
  // the loader that shifts the snow in autumn
  b.push(at(4.6, 0, 4.6, -0.7));
  b.surf = SURF.paint;
  b.box([-0.85, 0.55, -1.5], [0.85, 1.35, 1.2], scaleRgb(SIGNAL, 0.85), SIGNAL, 0.5);
  b.box([-0.7, 1.35, -1.4], [0.7, 1.7, -0.3], scaleRgb(SIGNAL, 0.85), SIGNAL, 0.5);
  b.surf = SURF.glass;
  b.box([-0.7, 1.35, -0.25], [0.7, 2.45, 0.95], scaleRgb(GLASS, 1.2), DARK, 0.6, 0.2);
  b.surf = SURF.paint;
  for (const s of [-1, 1]) for (const z of [-0.95, 0.75]) b.wheel([s * 0.95, 0.55, z], [1, 0, 0], 0.55, 0.36, 10, DARK, rgb('#8f979e'));
  b.surf = SURF.steel;
  for (const s of [-1, 1]) b.beam([s * 0.6, 1.1, 1.1], [s * 0.6, 0.55, 2.4], 0.07, DARK);
  b.box([-1.05, 0.12, 2.3], [1.05, 0.95, 2.5], rgb('#59636d'));
  b.box([-1.05, 0.12, 2.5], [1.05, 0.2, 3.2], rgb('#59636d'));
  for (const s of [-1, 1]) b.box([s * 1.05 - 0.04, 0.12, 2.3], [s * 1.05 + 0.04, 0.8, 3.2], rgb('#59636d'));
  b.pop();
  board(b, -6.6, 4.6, 0.35, 1.7, rgb('#2f6f9a'));
  lamp(b, 6.9, 2.9, 3.2);
  b.surf = SURF.plain;
}

/** A staff house: a plain timber house of rooms, an outside stair, letterboxes, washing on the line. */
export function addStaff(b: MeshBuilder, rnd: () => number): void {
  const w = 11.5;
  const d = 8.4;
  const cz = -2.6;
  b.push(at(0, 0, cz));
  addChalet(b, rnd, { w, d, timberFloors: 2, balcony: true });
  b.pop();
  const front = cz + d / 2;
  // an outside stair up the right-hand wall to the first floor
  const sx = w / 2 + 0.22;
  b.surf = SURF.steel;
  const steps = 9;
  for (let k = 0; k < steps; k++) {
    const z = front - 0.6 - k * 0.52;
    const y = 0.3 + k * 0.36;
    b.box([sx, y, z - 0.52], [sx + 1.1, y + 0.07, z], rgb('#59636d'), rgb('#8f979e'), 0.3);
  }
  const topZ = front - 0.6 - steps * 0.52;
  const topY = 0.3 + steps * 0.36;
  b.box([sx, topY, topZ - 1.4], [sx + 1.1, topY + 0.08, topZ], rgb('#59636d'), rgb('#8f979e'), 0.4);
  b.beam([sx + 1.08, 0.2, front - 0.6], [sx + 1.08, topY, topZ], 0.06, rgb('#59636d'));
  b.beam([sx + 1.08, 1.25, front - 0.6], [sx + 1.08, topY + 1.05, topZ], 0.035, rgb('#59636d'));
  b.beam([sx + 1.08, topY + 1.05, topZ], [sx + 1.08, topY + 1.05, topZ - 1.4], 0.035, rgb('#59636d'));
  for (const z of [topZ, topZ - 1.4]) b.box([sx + 1.02, -0.5, z - 0.05], [sx + 1.14, topY + 1.05, z + 0.05], rgb('#59636d'));
  b.surf = SURF.planks;
  b.quad([sx + 0.02, topY + 0.08, topZ - 1.1], [sx + 0.02, topY + 0.08, topZ - 0.2], [sx + 0.02, topY + 2.1, topZ - 0.2], [sx + 0.02, topY + 2.1, topZ - 1.1], scaleRgb(TIMBER[0], 0.7), [1, 0, 0]);
  // letterboxes by the door, a board with the house's name
  b.surf = SURF.paint;
  for (let k = 0; k < 6; k++) b.box([-4.6 + (k % 3) * 0.46, 1.2 + Math.floor(k / 3) * 0.36, front + 0.03], [-4.2 + (k % 3) * 0.46, 1.5 + Math.floor(k / 3) * 0.36, front + 0.16], k % 2 ? rgb('#d9dde0') : rgb('#c9ced3'));
  sign(b, 0, 3.02, front + 0.3, 3.0, rgb('#3e7a4a'), 0.5);
  // washing on a line, skis in a rack, bicycles' stand, a bench
  b.surf = SURF.plain;
  const lx0 = -6.4;
  const lx1 = -1.6;
  const lz = front + 3.4;
  for (const x of [lx0, lx1]) b.box([x - 0.05, -0.4, lz - 0.05], [x + 0.05, 2.1, lz + 0.05], BEAM);
  b.beam([lx0, 2.0, lz], [lx1, 2.0, lz], 0.012, DARK);
  b.surf = SURF.paint;
  const wash = [rgb('#f1ece2'), BRIGHT[1], BRIGHT[3], rgb('#f1ece2'), BRIGHT[2], BRIGHT[4]];
  for (let k = 0; k < 6; k++) {
    const x = lx0 + 0.45 + k * 0.72;
    const hh = 0.55 + ((k * 7) % 3) * 0.18;
    b.box([x, 2.0 - hh, lz - 0.012], [x + 0.5, 2.0, lz + 0.012], wash[k]);
  }
  skiRack(b, 2.2, 5.0, front + 0.5);
  bench(b, -0.6, front + 0.6, 0, 2.0);
  lamp(b, 6.6, front + 2.6, 3.2);
  b.surf = SURF.plain;
}

/** A supply depot: a store with a loading ramp, a lorry backed up to it, and the cages that ride up on the lift. */
export function addSupply(b: MeshBuilder, _rnd: () => number): void {
  const clad = rgb('#7d8a86');
  const x0 = -6.6;
  const x1 = 2.4;
  const z0 = -6.6;
  const z1 = -1.6;
  const hB = 3.5;
  const hF = 4.5;
  const dock = 0.9;
  b.surf = SURF.concrete;
  b.box([x0 - 0.12, -2.5, z0 - 0.12], [x1 + 0.12, dock, z1 + 0.12], CONCRETE, CONCRETE, 0.6);
  b.surf = SURF.paint;
  b.box([x0, dock, z0], [x1, hB, z0 + 0.25], clad);
  slantWalls(b, x0, x1, z0, z1, dock, hB, hF, clad);
  b.box([x0, dock, z1 - 0.2], [x1, hF, z1], clad);
  monoRoof(b, x0, x1, z0, z1, hB, hF, ROOF[2], 0.7);
  // the ramp, its two doors, rubber buffers, steps up at the end
  b.surf = SURF.concrete;
  b.box([x0, -2, z1], [x1, dock, z1 + 1.9], scaleRgb(CONCRETE, 0.92), CONCRETE, 0.6);
  rollerDoor(b, x0 + 0.7, x0 + 3.9, dock, 3.5, z1 + 0.02, rgb('#d9dde0'), 0.5);
  rollerDoor(b, x0 + 4.9, x0 + 8.1, dock, 3.5, z1 + 0.02, rgb('#d9dde0'), 0.25);
  b.surf = SURF.plain;
  for (const x of [x0 + 5.3, x0 + 7.7]) b.box([x - 0.12, dock - 0.5, z1 + 1.9], [x + 0.12, dock - 0.05, z1 + 2.02], DARK);
  b.surf = SURF.concrete;
  for (let k = 0; k < 3; k++) b.box([x1, -1, z1 + 0.2], [x1 + 0.4 + k * 0.4, dock - 0.3 - k * 0.3, z1 + 1.7], CONCRETE, CONCRETE, 0.5);
  sign(b, x0 + 4.4, 3.65, z1 + 0.03, 3.4, rgb('#c8402f'), 0.6);
  b.surf = SURF.plain;
  b.box([x0 + 4.25, 3.55, z1 + 0.02], [x0 + 4.55, 3.4, z1 + 0.2], LAMP, rgb('#3a3a3a'), 0, 1);
  // goods on the ramp: crates on a pallet, kegs
  b.surf = SURF.boards;
  b.box([x0 + 1.0, dock, z1 + 0.5], [x0 + 2.3, dock + 0.14, z1 + 1.6], scaleRgb(BENCH, 0.8));
  b.surf = SURF.paint;
  const crate = [BRIGHT[3], BRIGHT[1], BRIGHT[2], BRIGHT[4]];
  for (let k = 0; k < 4; k++) b.box([x0 + 1.05 + (k % 2) * 0.62, dock + 0.14 + Math.floor(k / 2) * 0.42, z1 + 0.6], [x0 + 1.62 + (k % 2) * 0.62, dock + 0.54 + Math.floor(k / 2) * 0.42, z1 + 1.5], crate[k]);
  b.surf = SURF.steel;
  for (let k = 0; k < 3; k++) b.cylinder(x0 + 3.0 + k * 0.52, z1 + 1.3, dock, dock + 0.62, 0.22, 0.22, 8, rgb('#c9ced3'), true);
  // the lorry, backed onto the second door
  b.push(at(x0 + 6.5, 0, z1 + 2.05));
  b.surf = SURF.paint;
  b.box([-1.25, dock + 0.05, 0], [1.25, 3.5, 4.2], rgb('#f1ece2'), rgb('#e3dfd6'), 0.6);
  b.box([-1.2, 1.7, 0.6], [1.2, 2.5, 4.215], BRIGHT[1]);
  b.box([-1.15, 0.5, 4.35], [1.15, 2.6, 5.9], scaleRgb(BRIGHT[3], 0.85), BRIGHT[3], 0.5);
  b.surf = SURF.glass;
  b.quad([-1.0, 1.6, 5.92], [1.0, 1.6, 5.92], [1.0, 2.45, 5.92], [-1.0, 2.45, 5.92], scaleRgb(GLASS, 1.2), [0, 0, 1], 0, 0.1);
  for (const s of [-1, 1]) b.quad([s * 1.17, 1.6, 4.9], [s * 1.17, 1.6, 5.7], [s * 1.17, 2.4, 5.7], [s * 1.17, 2.4, 4.9], scaleRgb(GLASS, 1.2), [s, 0, 0]);
  b.surf = SURF.paint;
  for (const s of [-1, 1]) for (const z of [1.0, 2.0, 5.1]) b.wheel([s * 1.1, 0.5, z], [1, 0, 0], 0.5, 0.3, 10, DARK, rgb('#8f979e'));
  b.surf = SURF.steel;
  b.box([-1.2, 0.5, 0.2], [1.2, 0.9, 4.3], DARK);
  b.pop();
  // the cages the goods ride up in, waiting by the lift
  const cage = (x: number, z: number, full: boolean) => {
    b.surf = SURF.steel;
    const c = SIGNAL;
    for (const sx of [0, 1.5]) for (const sz of [0, 1.2]) b.box([x + sx - 0.04, 0, z + sz - 0.04], [x + sx + 0.04, 1.7, z + sz + 0.04], c);
    for (const y of [0.06, 0.9, 1.7]) {
      for (const sz of [0, 1.2]) b.beam([x, y, z + sz], [x + 1.5, y, z + sz], 0.03, c);
      for (const sx of [0, 1.5]) b.beam([x + sx, y, z], [x + sx, y, z + 1.2], 0.03, c);
    }
    b.beam([x + 0.75, 1.7, z + 0.6], [x + 0.75, 2.3, z + 0.6], 0.04, DARK);
    b.wheel([x + 0.75, 2.36, z + 0.6], [1, 0, 0], 0.14, 0.05, 8, DARK);
    if (full) {
      b.surf = SURF.paint;
      b.box([x + 0.12, 0.08, z + 0.12], [x + 0.8, 0.6, z + 1.08], crate[1]);
      b.box([x + 0.84, 0.08, z + 0.12], [x + 1.38, 0.5, z + 1.08], crate[2]);
      b.box([x + 0.2, 0.6, z + 0.2], [x + 0.9, 1.05, z + 1.0], crate[0]);
    }
  };
  cage(3.6, -4.6, true);
  cage(3.9, -2.6, false);
  cage(5.6, -4.2, true);
  lamp(b, 4.6, 0.6, 3.3);
  bollard(b, x0 - 0.6, z1 + 2.6);
  b.surf = SURF.plain;
}

// ───────────────────────────── the landmarks ─────────────────────────────

/** A summit chapel: white walls under a steep shingle roof, a bell turret, a bench in its lee. */
export function addChapel(b: MeshBuilder, _rnd: () => number): void {
  const white = rgb('#f1eee6');
  const shingle = rgb('#4a3d35');
  const hw = 1.65;
  const z0 = -2.6;
  const z1 = 1.5;
  const wall = 3.1;
  const pitch = 0.98;
  const ridge = wall + hw * Math.tan(pitch);
  b.surf = SURF.stone;
  b.box([-hw - 0.14, -2.5, z0 - 0.14], [hw + 0.14, 0.6, z1 + 0.14], STONE, STONE, 0.7);
  b.surf = SURF.plaster;
  b.box([-hw, 0.6, z0], [hw, wall, z1], white);
  for (const s of [-1, 1]) {
    const z = s > 0 ? z1 : z0;
    b.tri([-hw, wall, z], [hw, wall, z], [0, ridge, z], white, white, white, [0, 0, s]);
  }
  // the apse: half a drum at the back under its own little roof
  b.cylinder(0, z0, 0.6, 2.5, 1.25, 1.25, 8, white);
  b.surf = SURF.roof;
  b.cylinder(0, z0, 2.5, 3.5, 1.42, 0.05, 8, shingle, true, 0.7);
  b.push(at(0, 0, (z0 + z1) / 2));
  gableRoof(b, hw * 2, z1 - z0, wall, pitch, 0.4, 0.4, shingle);
  b.pop();
  // the door, a round window over it, a lantern beside it
  b.surf = SURF.planks;
  b.quad([-0.5, 0.6, z1 + 0.03], [0.5, 0.6, z1 + 0.03], [0.5, 2.5, z1 + 0.03], [-0.5, 2.5, z1 + 0.03], rgb('#5a3b2b'), [0, 0, 1]);
  b.tri([-0.5, 2.5, z1 + 0.03], [0.5, 2.5, z1 + 0.03], [0, 2.95, z1 + 0.03], rgb('#5a3b2b'), rgb('#5a3b2b'), rgb('#5a3b2b'), [0, 0, 1]);
  b.surf = SURF.plain;
  b.box([-0.03, 0.6, z1 + 0.035], [0.03, 2.9, z1 + 0.05], BEAM);
  b.surf = SURF.stone;
  b.box([-0.9, -1.5, z1], [0.9, 0.55, z1 + 0.9], scaleRgb(STONE, 0.92), STONE, 0.8);
  b.surf = SURF.paint;
  b.wheel([0, 3.75, z1 + 0.02], [0, 0, 1], 0.4, 0.06, 10, FRAME);
  b.forceGlow = 0.7;
  b.surf = SURF.glass;
  b.wheel([0, 3.75, z1 + 0.1], [0, 0, 1], 0.3, 0.04, 10, rgb('#d9a85a'));
  b.forceGlow = null;
  b.surf = SURF.plain;
  b.box([0.78, 2.0, z1 + 0.04], [1.0, 2.34, z1 + 0.26], LAMP, rgb('#3a3a3a'), 0, 1);
  for (const s of [-1, 1]) windowAt(b, s * hw, 1.5, -0.6, s, 0, 0.55, 1.3, 0.85, null);
  // the turret on the ridge over the door: an open belfry, a spire, a gilded cross
  const tz = z1 - 0.75;
  const ty = ridge - 0.45;
  b.surf = SURF.planks;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box([sx * 0.42 - 0.07, ty, tz + sz * 0.42 - 0.07], [sx * 0.42 + 0.07, ty + 1.5, tz + sz * 0.42 + 0.07], TIMBER[0]);
  b.box([-0.5, ty, tz - 0.5], [0.5, ty + 0.5, tz + 0.5], TIMBER[0]);
  b.box([-0.52, ty + 1.42, tz - 0.52], [0.52, ty + 1.56, tz + 0.52], BEAM);
  b.surf = SURF.paint;
  const gold = rgb('#d9b24a');
  b.cylinder(0, tz, ty + 0.8, ty + 1.2, 0.2, 0.1, 6, gold, true);
  const apex: V3 = [0, ty + 3.5, tz];
  const c: V3[] = [
    [-0.62, ty + 1.56, tz - 0.62],
    [0.62, ty + 1.56, tz - 0.62],
    [0.62, ty + 1.56, tz + 0.62],
    [-0.62, ty + 1.56, tz + 0.62],
  ];
  b.surf = SURF.roof;
  for (let i = 0; i < 4; i++) {
    const p = c[i];
    const q = c[(i + 1) % 4];
    b.tri(p, q, apex, shingle, shingle, scaleRgb(shingle, 1.25), [p[0] + q[0], 0.6, p[2] + q[2] - 2 * tz], 0.6, 0.6, 1);
  }
  b.surf = SURF.paint;
  b.box([-0.035, ty + 3.4, tz - 0.035], [0.035, ty + 4.4, tz + 0.035], gold);
  b.box([-0.26, ty + 3.98, tz - 0.035], [0.26, ty + 4.05, tz + 0.035], gold);
  // a bench in the sun against the wall, a low wall of stones round the front, a cross for the view
  bench(b, hw + 0.45, -0.4, Math.PI / 2, 1.9);
  b.surf = SURF.stone;
  const arc: [number, number][] = [];
  for (let k = 0; k <= 6; k++) {
    const a = -0.5 + (k / 6) * 1.9;
    arc.push([-Math.cos(a) * 3.6, 0.6 + Math.sin(a) * 3.3]);
  }
  for (let k = 0; k < arc.length - 1; k++) b.beam([arc[k][0], 0.22, arc[k][1]], [arc[k + 1][0], 0.22, arc[k + 1][1]], 0.3, scaleRgb(STONE, 0.9), 0.8);
  b.surf = SURF.plain;
  b.box([2.9, -0.5, 2.6], [3.06, 2.7, 2.76], BEAM);
  b.box([2.38, 1.85, 2.62], [3.58, 2.0, 2.74], BEAM);
  b.forceSnow = 2;
  b.box([2.38, 2.0, 2.6], [3.58, 2.12, 2.76], SNOW);
  b.forceSnow = null;
  b.surf = SURF.plain;
}

/** An igloo village: five igloos round a bar of ice, torches, a hut to check in at. While `melted`, only what is not snow stands. */
export function addIgloo(b: MeshBuilder, _rnd: () => number, melted: boolean): void {
  const snow = scaleRgb(SNOW, 0.93);
  const bz = 0.3;
  const R = 6.3;
  const angles = [180, 118, -118, 62, -62];
  for (const deg of angles) {
    const a = (deg * Math.PI) / 180;
    const x = Math.sin(a) * R;
    const z = bz + Math.cos(a) * R;
    // (its own +z looks to the middle, where the bar is)
    b.push(at(x, 0, z, Math.atan2(-Math.sin(a), -Math.cos(a))));
    if (melted) {
      // what a thaw leaves: a ring of slush, and the skins and the lamp put by on a pallet
      b.forceSnow = 2;
      b.surf = SURF.plain;
      b.cylinder(0, 0, 0, 0.32, 2.3, 1.9, 10, scaleRgb(snow, 0.9), true);
      b.forceSnow = null;
      b.surf = SURF.boards;
      b.box([-0.6, 0, 2.7], [0.6, 0.14, 3.6], scaleRgb(BENCH, 0.8));
      b.surf = SURF.paint;
      b.box([-0.5, 0.14, 2.8], [0.5, 0.4, 3.5], rgb('#8a5a35'));
    } else {
      b.forceSnow = 2;
      b.surf = SURF.plain;
      b.cylinder(0, 0, -0.3, 0.95, 2.35, 2.2, 10, snow);
      b.cylinder(0, 0, 0.95, 1.7, 2.2, 1.62, 10, snow);
      b.cylinder(0, 0, 1.7, 2.2, 1.62, 0.88, 10, snow);
      b.cylinder(0, 0, 2.2, 2.44, 0.88, 0.2, 10, snow, true);
      // the way in: a low tunnel
      b.box([-0.8, -0.3, 1.5], [0.8, 1.2, 3.1], scaleRgb(snow, 0.9), snow);
      b.box([-0.58, 1.2, 1.5], [0.58, 1.45, 3.05], scaleRgb(snow, 0.9), snow);
      b.forceSnow = null;
      b.surf = SURF.glass;
      b.quad([-0.46, 0, 3.12], [0.46, 0, 3.12], [0.46, 1.02, 3.12], [-0.46, 1.02, 3.12], rgb('#5a3418'), [0, 0, 1], 0, 0.95);
      b.surf = SURF.paint;
      b.box([-0.42, 0.02, 3.14], [0.42, 0.07, 4.0], rgb('#8a5a35'), rgb('#9c6a42'));
      b.surf = SURF.plain;
      b.box([0.62, 0.9, 3.12], [0.8, 1.14, 3.3], LAMP, rgb('#3a3a3a'), 0, 1);
    }
    b.pop();
  }
  if (!melted) {
    // the bar: a ring of ice blocks lit from inside, bottles on a block in the middle
    const ring = ellipse(0, bz, 1.5, 1.5, 8);
    b.surf = SURF.glass;
    // (a faint light in the ice, no more: a block that glows all over reads as a lamp, not as ice)
    b.forceGlow = 0.014;
    wallAlong(b, ring, 0.42, 0, 1.12, ICE, scaleRgb(ICE, 1.08), 0, (k) => k === 4);
    b.forceGlow = null;
    b.box([-0.4, 0, bz - 0.4], [0.4, 1.3, bz + 0.4], scaleRgb(ICE, 0.95), ICE);
    b.surf = SURF.paint;
    const bottle = [BRIGHT[4], BRIGHT[2], BRIGHT[3], BRIGHT[1]];
    for (let k = 0; k < 4; k++) b.cylinder(-0.24 + (k % 2) * 0.48, bz - 0.24 + Math.floor(k / 2) * 0.48, 1.3, 1.68, 0.07, 0.04, 6, bottle[k], true);
    // stools cut from logs
    b.surf = SURF.boards;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.5;
      b.cylinder(Math.sin(a) * 2.6, bz + Math.cos(a) * 2.6, 0, 0.62, 0.24, 0.24, 7, TIMBER[2], true, 0.4);
    }
  }
  // a bowl of fire either side of the way in, torches along the boards
  for (const s of [-1, 1]) {
    const fx = s * 2.5;
    const fz = bz + 4.1;
    b.surf = SURF.steel;
    for (let k = 0; k < 3; k++) b.beam([fx + Math.sin(k * 2.1) * 0.42, 0, fz + Math.cos(k * 2.1) * 0.42], [fx, 0.7, fz], 0.03, DARK);
    b.cylinder(fx, fz, 0.66, 0.9, 0.2, 0.48, 8, DARK, true);
    if (!melted) {
      b.surf = SURF.plain;
      b.forceGlow = 1;
      b.cylinder(fx, fz, 0.9, 1.4, 0.3, 0.03, 6, rgb('#ffb347'));
      b.forceGlow = null;
    }
  }
  b.surf = SURF.boards;
  b.box([-0.75, 0.02, bz + 2.3], [0.75, 0.1, 9.0], scaleRgb(DECK, 0.75), DECK, 0.5);
  for (const z of [6.1, 7.6]) for (const s of [-1, 1]) torch(b, s * 1.15, z);
  // the arch at the way in with the name on it, and the hut where guests check in
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.box([s * 1.5 - 0.09, -0.5, 8.85], [s * 1.5 + 0.09, 3.0, 9.03], BEAM);
  b.box([-1.75, 2.9, 8.83], [1.75, 3.1, 9.05], BEAM);
  b.surf = SURF.paint;
  b.box([-1.3, 2.25, 8.88], [1.3, 2.85, 9.0], rgb('#2f5f8a'));
  b.box([-1.1, 2.4, 9.0], [1.1, 2.7, 9.03], melted ? rgb('#c8402f') : CREAM, melted ? rgb('#c8402f') : CREAM, 0, melted ? 0 : 0.3);
  b.forceSnow = 2;
  b.surf = SURF.plain;
  b.box([-1.7, 3.1, 8.85], [1.7, 3.34, 9.03], SNOW);
  b.forceSnow = null;
  cabin(b, -6.9, 7.9, 2.8, 2.3, 2.2, 0.6, TIMBER[1], ROOF[0]);
  if (!melted) bulbs(b, [-1.5, 2.9, 8.94], [-5.7, 2.9, 8.5], 7, 0.35);
  b.surf = SURF.plain;
}

/** The near end of a suspension bridge: the portal its ropes hang from, their anchors, a till and a board. The deck is drawn where it really hangs. */
export function addBridgeHead(b: MeshBuilder, _rnd: () => number): void {
  const steel = rgb('#59636d');
  const zp = 1.75;
  const deck = 0.345;
  // anchors the ropes are made fast to, behind the portal
  b.surf = SURF.concrete;
  for (const s of [-1, 1]) b.box([s * 1.5 - 0.55, -2.5, -2.6], [s * 1.5 + 0.55, 0.7, -1.3], CONCRETE, CONCRETE, 0.7);
  // the portal: two posts and a beam, stayed back to the anchors
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    b.box([s * 0.82 - 0.11, -1.5, zp - 0.11], [s * 0.82 + 0.11, 3.5, zp + 0.11], steel);
    b.beam([s * 0.82, 3.4, zp], [s * 1.5, 0.6, -1.9], 0.04, DARK);
    b.beam([s * 0.82, 1.25, zp], [s * 1.5, 0.6, -1.9], 0.035, DARK);
  }
  b.box([-0.95, 3.2, zp - 0.1], [0.95, 3.5, zp + 0.1], steel);
  b.surf = SURF.paint;
  b.wheel([0, 3.95, zp], [0, 0, 1], 0.42, 0.08, 12, rgb('#2f6f9a'), rgb('#f4f1ea'));
  // boards up from the ground to the deck, with a rail
  b.surf = SURF.boards;
  b.push(M().makeTranslation(0, 0, -0.9).multiply(M().makeRotationX(-Math.atan2(deck + 0.05, 2.6))));
  b.box([-0.62, -0.06, 0], [0.62, 0.02, 2.7], scaleRgb(DECK, 0.75), DECK, 0.4);
  b.pop();
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    b.beam([s * 0.66, 0.95, -0.9], [s * 0.82, 1.25, zp], 0.03, steel);
    b.box([s * 0.66 - 0.04, -0.3, -0.94], [s * 0.66 + 0.04, 0.95, -0.86], steel);
  }
  // a turnstile, the till, a board that says how long and how deep
  b.box([-0.05, 0, -1.25], [0.05, 1.0, -1.15], steel);
  for (let k = 0; k < 3; k++) b.beam([0, 0.95, -1.2], [Math.sin(k * 2.1) * 0.5, 0.95, -1.2 + Math.cos(k * 2.1) * 0.5], 0.025, rgb('#d9dde0'));
  cabin(b, -3.1, -0.6, 2.3, 2.0, 2.15, 0.9, TIMBER[1], ROOF[2]);
  board(b, 2.9, 0.4, -0.5, 1.6, rgb('#2f6f9a'));
  lamp(b, 1.9, -1.9, 3.0);
  bench(b, 3.1, -2.4, -0.3, 1.8);
  b.surf = SURF.plain;
}
