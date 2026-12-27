import * as THREE from 'three/webgpu';
import { BEAM, FRAME, GLASS, ROOF, STONE, TIMBER, gableRoof } from './buildings';
import { BENCH, DECK, STEEL, flag } from './lodgeParts';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';

/**
 * Things to do without skis: a paragliding launch, an alpine coaster, a rope course, a bathing
 * beach with boats, the start of a via ferrata, a zip line. Front towards +z (down the hill, or
 * toward the water), as in `lodges.ts`; lengths are metres divided by the building scale.
 */

type V3 = [number, number, number];
const M = () => new THREE.Matrix4();
const at = (x: number, y: number, z: number, ry = 0): THREE.Matrix4 => M().makeTranslation(x, y, z).multiply(M().makeRotationY(ry));
const DARK = rgb('#2b3036');
const RAIL = rgb('#c9ced3');
const ROPE = rgb('#d8c9a0');
const SAND = rgb('#d9c79a');
const BRIGHT = ['#e2622a', '#2f8fbf', '#e8b92e', '#c8402f', '#3aa06a', '#8a4fb0'].map(rgb);

/** A small timber hut with a gable roof: w wide, d deep, walls h high, its middle at x,z. */
function hut(b: MeshBuilder, x: number, z: number, w: number, d: number, h: number, ry: number, wall: RGB, roof: RGB, door = true): void {
  b.push(at(x, 0, z, ry));
  b.surf = SURF.boards;
  b.box([-w / 2, 0, -d / 2], [w / 2, h, d / 2], wall, wall);
  b.surf = SURF.roof;
  gableRoof(b, w, d, h, 0.55, 0.45, 0.35, roof);
  b.surf = SURF.plain;
  if (door) {
    b.box([-0.45, 0, d / 2], [0.45, 1.9, d / 2 + 0.05], BEAM);
    b.surf = SURF.glass;
    b.box([w * 0.22, 1.0, d / 2], [w * 0.22 + 0.8, 1.7, d / 2 + 0.05], GLASS, FRAME, 0, 0.5);
    b.surf = SURF.plain;
  }
  b.pop();
}

/** A board on two posts, with a pale panel that glows a little at night. */
function board(b: MeshBuilder, x: number, z: number, ry: number, w: number, col: RGB): void {
  b.push(at(x, 0, z, ry));
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.box([s * (w / 2 - 0.08) - 0.06, 0, -0.06], [s * (w / 2 - 0.08) + 0.06, 2.3, 0.06], BEAM);
  b.surf = SURF.paint;
  b.box([-w / 2, 1.3, -0.05], [w / 2, 2.2, 0.05], col);
  b.box([-w / 2 + 0.15, 1.45, 0.05], [w / 2 - 0.15, 2.05, 0.08], rgb('#f4e9c8'), rgb('#f4e9c8'), 0, 0.5);
  b.surf = SURF.plain;
  b.pop();
}

/** A paragliding launch: a matted ramp tipping over the edge, a wing laid out on it, the pilots' hut and a windsock. */
export function addLaunch(b: MeshBuilder, _rnd: () => number): void {
  const mat = rgb('#4f7a45');
  // the take-off: green matting on a timber frame, level at the back and falling away at the front
  b.surf = SURF.boards;
  b.box([-4.2, -1.5, -3.2], [4.2, 0.18, 1.2], scaleRgb(DECK, 0.8), mat, 0.25);
  b.push(M().makeTranslation(0, 0.18, 1.2).multiply(M().makeRotationX(0.3)));
  b.box([-4.2, -0.3, 0], [4.2, 0, 5.4], scaleRgb(DECK, 0.8), mat, 0.25);
  // a wing laid out ready, cells in two colours, lines running back to a harness
  b.surf = SURF.paint;
  for (let k = 0; k < 11; k++) {
    const x = -3.3 + k * 0.6;
    const bow = 0.9 * (1 - ((k - 5) / 5) ** 2);
    b.box([x, 0.02, 2.2 + bow], [x + 0.56, 0.16, 3.3 + bow], BRIGHT[k % 2 === 0 ? 0 : 2], BRIGHT[k % 2 === 0 ? 0 : 2], 0.1);
  }
  b.surf = SURF.plain;
  for (const x of [-2.6, -1.3, 0, 1.3, 2.6]) b.beam([x, 0.1, 2.6], [x * 0.15, 0.12, 0.7], 0.012, ROPE);
  b.box([-0.28, 0.02, 0.3], [0.28, 0.4, 0.9], DARK, BRIGHT[1]);
  b.pop();
  for (const s of [-1, 1]) for (const z of [-2.8, 0.8]) b.box([s * 4.0 - 0.1, -3, z - 0.1], [s * 4.0 + 0.1, 0.1, z + 0.1], BEAM);
  // the pilots' hut, with wings rolled up along its wall
  hut(b, -6.4, -3.0, 3.6, 3.0, 2.3, 0.5, TIMBER[1], ROOF[0]);
  b.surf = SURF.paint;
  for (let k = 0; k < 3; k++) b.wheel([-4.6 + k * 0.05, 0.38, -4.6 + k * 0.72], [0.5, 0, 0.87], 0.36, 1.1, 8, BRIGHT[(k * 2 + 1) % 6], DARK);
  // windsock on a tall mast, and streamers along the edge to read the air by
  b.surf = SURF.steel;
  b.cylinder(5.6, -2.4, 0, 6.2, 0.07, 0.05, 6, STEEL);
  b.surf = SURF.paint;
  b.push(M().makeTranslation(5.6, 6.0, -2.4).multiply(M().makeRotationY(0.5)).multiply(M().makeRotationX(0.18)));
  for (let k = 0; k < 4; k++) b.wheel([0, 0, 0.3 + k * 0.42], [0, 0, 1], 0.3 - k * 0.045, 0.42, 7, k % 2 ? rgb('#f2f0e8') : BRIGHT[0], k % 2 ? rgb('#f2f0e8') : BRIGHT[0]);
  b.pop();
  b.surf = SURF.plain;
  for (const x of [-4.4, 4.4]) {
    b.box([x - 0.03, 0, 5.0], [x + 0.03, 2.2, 5.06], BEAM);
    b.box([x, 1.7, 5.03], [x + 0.9, 2.1, 5.05], BRIGHT[3], BRIGHT[3]);
  }
  board(b, 4.6, -4.4, -0.4, 2.2, rgb('#24303a'));
  b.surf = SURF.boards;
  b.box([1.6, 0.45, -4.6], [3.4, 0.52, -4.1], BENCH, BENCH, 0.4);
  b.surf = SURF.plain;
  for (const x of [1.75, 3.25]) b.box([x - 0.05, 0, -4.55], [x + 0.05, 0.45, -4.15], BEAM);
}

/** An alpine coaster: the station with its sleds, and a loop of rail on posts that climbs, spirals and comes home. */
export function addCoaster(b: MeshBuilder, _rnd: () => number): void {
  const sledCol = BRIGHT[0];
  // the station: an open shed over the platform, a ticket window at its end
  b.surf = SURF.boards;
  b.box([-5.2, 0, -5.4], [5.2, 0.35, -2.2], scaleRgb(DECK, 0.85), DECK, 0.3);
  for (const x of [-5.0, -1.7, 1.7, 5.0]) for (const z of [-5.2, -2.4]) b.box([x - 0.1, 0.35, z - 0.1], [x + 0.1, 3.0, z + 0.1], BEAM);
  b.push(at(0, 0, -3.8));
  b.surf = SURF.roof;
  gableRoof(b, 11.2, 3.8, 3.0, 0.4, 0.5, 0.3, ROOF[1]);
  b.pop();
  // (the ticket hut stands in front, clear of the rail that comes in past that end)
  hut(b, -7.4, 1.4, 2.6, 2.6, 2.3, 1.57, TIMBER[2], ROOF[1]);
  // the rail through the station: the sleds come in at one end of the platform and leave by the other
  // (the rest of it, up the hill and back, is drawn where it really runs: see rides.ts)
  b.surf = SURF.steel;
  for (const s of [-1, 1]) b.beam([-6.2, 0.75, -3.0 + s * 0.3], [6.2, 0.75, -3.0 + s * 0.3], 0.05, RAIL);
  for (let x = -6.0; x <= 6.0; x += 1.2) b.beam([x, 0.66, -3.44], [x, 0.66, -2.56], 0.045, DARK);
  for (let x = -5.4; x <= 5.4; x += 3.6) b.box([x - 0.07, 0.3, -3.07], [x + 0.07, 0.63, -2.93], STEEL);
  // sleds waiting at the platform
  const sled = (x: number, col: RGB): void => {
    b.push(M().makeTranslation(x, 0.8, -3.0).multiply(M().makeRotationY(Math.PI / 2)));
    b.surf = SURF.paint;
    b.box([-0.33, 0.1, -0.72], [0.33, 0.36, 0.78], col, scaleRgb(col, 1.1));
    b.box([-0.33, 0.36, -0.72], [0.33, 0.9, -0.56], col);
    b.surf = SURF.plain;
    for (const s of [-1, 1]) b.box([s * 0.37 - 0.025, 0.3, 0.02], [s * 0.37 + 0.025, 0.7, 0.09], DARK);
    b.pop();
  };
  sled(-3.4, sledCol);
  sled(-1.6, BRIGHT[1]);
  sled(0.2, BRIGHT[2]);
  board(b, 6.8, -5.0, -0.5, 2.4, rgb('#7a2d22'));
  flag(b, -9.4, 2.6, BRIGHT[2]);
  b.surf = SURF.plain;
}

/** A rope course: tall poles with platforms at two heights, plank bridges, a net and a wire between them, and a hut for the harnesses. */
export function addRopes(b: MeshBuilder, _rnd: () => number): void {
  const pole = rgb('#6b4a32');
  const posts: [number, number][] = [
    [-5.5, -3.5],
    [0, -5.2],
    [5.5, -3.2],
    [4.6, 3.4],
    [-1.0, 4.8],
    [-6.0, 2.2],
  ];
  b.surf = SURF.boards;
  for (const [x, z] of posts) {
    b.cylinder(x, z, -1, 9.2, 0.26, 0.19, 7, pole);
    for (const y of [3.2, 6.4]) {
      b.box([x - 1.0, y, z - 1.0], [x + 1.0, y + 0.12, z + 1.0], DECK, DECK, 0.3);
      for (const [ax, az] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.box([x + ax * 0.95 - 0.03, y + 0.12, z + az * 0.95 - 0.03], [x + ax * 0.95 + 0.03, y + 1.1, z + az * 0.95 + 0.03], BEAM);
    }
  }
  b.surf = SURF.plain;
  // between the poles: a plank bridge, a net, a single wire with a hand line, swinging steps, a beam
  const span = (i: number, j: number, y: number, kind: number): void => {
    const [ax, az] = posts[i];
    const [bx, bz] = posts[j];
    const dx = bx - ax;
    const dz = bz - az;
    const l = Math.hypot(dx, dz);
    const ux = dx / l;
    const uz = dz / l;
    const from: V3 = [ax + ux, y + 0.14, az + uz];
    const to: V3 = [bx - ux, y + 0.14, bz - uz];
    for (const s of [-1, 1]) b.beam([from[0] - uz * 0.45 * s, y + 1.1, from[2] + ux * 0.45 * s], [to[0] - uz * 0.45 * s, y + 1.1, to[2] + ux * 0.45 * s], 0.018, ROPE);
    const n = Math.max(3, Math.round((l - 2) / 0.7));
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      const sag = Math.sin(f * Math.PI) * 0.35;
      const px = from[0] + (to[0] - from[0]) * f;
      const pz = from[2] + (to[2] - from[2]) * f;
      if (kind === 0) b.beam([px - uz * 0.4, y + 0.1 - sag, pz + ux * 0.4], [px + uz * 0.4, y + 0.1 - sag, pz - ux * 0.4], 0.06, DECK);
      else if (kind === 1 && k < n) {
        b.beam([px - uz * 0.45, y + 1.1, pz + ux * 0.45], [px + uz * 0.45, y - sag, pz - ux * 0.45], 0.014, ROPE);
        b.beam([px + uz * 0.45, y + 1.1, pz - ux * 0.45], [px - uz * 0.45, y - sag, pz + ux * 0.45], 0.014, ROPE);
      } else if (kind === 3 && k % 2 === 0) {
        b.beam([px, y + 1.1, pz], [px, y + 0.1 - sag, pz], 0.012, ROPE);
        b.box([px - 0.22, y - sag, pz - 0.22], [px + 0.22, y + 0.08 - sag, pz + 0.22], BRIGHT[(k / 2) % 6]);
      }
    }
    if (kind === 2) b.beam(from, to, 0.025, STEEL);
    if (kind === 4) b.beam([from[0], y + 0.08, from[2]], [to[0], y + 0.08, to[2]], 0.09, pole);
  };
  span(0, 1, 3.2, 0);
  span(1, 2, 3.2, 1);
  span(2, 3, 3.2, 3);
  span(3, 4, 3.2, 4);
  span(4, 5, 3.2, 0);
  span(0, 2, 6.4, 2);
  span(2, 4, 6.4, 3);
  span(4, 0, 6.4, 1);
  // the way up: a ladder on the first pole; the way down: a wire from the top to a landing post
  for (let k = 0; k < 11; k++) b.box([-5.5 - 0.3, 0.3 + k * 0.28, -3.5 + 0.28], [-5.5 + 0.3, 0.34 + k * 0.28, -3.5 + 0.32], BEAM);
  b.surf = SURF.steel;
  b.beam([-6.0, 7.4, 2.2], [-9.4, 1.6, 6.6], 0.02, STEEL);
  b.cylinder(-9.6, 6.8, 0, 2.2, 0.12, 0.1, 6, pole);
  b.surf = SURF.plain;
  // bark chips underfoot, the hut, a bench, a board
  b.box([-7.4, -0.6, -6.6], [7.0, 0.06, 6.4], scaleRgb(rgb('#7a5a3c'), 0.8), rgb('#7a5a3c'), 0.5);
  hut(b, 8.6, -5.4, 3.2, 2.8, 2.3, -0.6, TIMBER[0], ROOF[2]);
  for (let k = 0; k < 5; k++) b.box([7.0 + k * 0.3, 1.2, -3.55], [7.18 + k * 0.3, 1.75, -3.5], BRIGHT[(k * 2) % 6]);
  board(b, 8.6, 1.4, -1.2, 2.2, rgb('#2f5d3a'));
  flag(b, 8.8, 4.2, BRIGHT[4]);
}

/** A bathing beach with boats: sand, a jetty with a diving tower, parasols and loungers, rowing boats pulled up, a changing hut. */
export function addLido(b: MeshBuilder, rnd: () => number): void {
  // the beach, shelving toward the water at the front
  b.surf = SURF.plain;
  b.box([-9.5, -1.4, -2.5], [9.5, 0.12, 5.0], scaleRgb(SAND, 0.85), SAND, 0.15);
  // (it shelves away under the water, as a beach does)
  b.quad([-9.5, 0.12, 5.0], [9.5, 0.12, 5.0], [9.5, -1.6, 11.5], [-9.5, -1.6, 11.5], SAND, [0, 1, 0.2]);
  for (const s of [-1, 1]) b.quad([s * 9.5, 0.12, 5.0], [s * 9.5, -1.6, 11.5], [s * 9.5, -1.6, 5.0], [s * 9.5, -1.6, 5.0], scaleRgb(SAND, 0.85), [s, 0, 0]);
  // changing hut and kiosk at the back, striped awning
  hut(b, -5.6, -5.0, 5.0, 3.0, 2.4, 0, rgb('#e9e2d0'), rgb('#2f7fa8'));
  hut(b, 3.2, -5.2, 3.2, 2.6, 2.3, 0, rgb('#e9e2d0'), rgb('#c8402f'));
  b.surf = SURF.paint;
  for (let k = 0; k < 6; k++) b.box([1.7 + k * 0.5, 2.0, -3.9], [2.2 + k * 0.5, 2.08, -2.9], k % 2 ? rgb('#f2f0e8') : rgb('#c8402f'));
  // the jetty, out over the water, a diving tower at its end and a ladder
  b.surf = SURF.boards;
  b.box([-1.1, 0.42, 4.0], [1.1, 0.55, 15.5], scaleRgb(DECK, 0.85), DECK, 0.2);
  b.box([-2.6, 0.42, 13.0], [2.6, 0.55, 15.5], scaleRgb(DECK, 0.85), DECK, 0.2);
  b.surf = SURF.plain;
  for (let z = 5; z <= 15; z += 2.5) for (const s of [-1, 1]) b.cylinder(s * 1.0, z, -2.4, 0.5, 0.11, 0.11, 6, BEAM);
  for (const s of [-1, 1]) b.cylinder(s * 2.5, 15.3, -2.4, 0.5, 0.11, 0.11, 6, BEAM);
  b.surf = SURF.steel;
  for (const [x, z] of [[1.6, 13.4], [2.4, 13.4], [1.6, 14.4], [2.4, 14.4]]) b.cylinder(x, z, 0.55, 3.3, 0.05, 0.05, 5, STEEL);
  b.surf = SURF.boards;
  b.box([1.4, 3.3, 13.2], [2.6, 3.4, 16.4], DECK, DECK, 0.2);
  b.box([1.5, 1.9, 13.2], [2.5, 2.0, 15.6], DECK, DECK, 0.2);
  b.surf = SURF.steel;
  for (let k = 0; k < 6; k++) b.box([-2.5, -0.9 + k * 0.28, 15.5], [-1.9, -0.86 + k * 0.28, 15.54], STEEL);
  // parasols and loungers in two rows
  b.surf = SURF.paint;
  for (let k = 0; k < 6; k++) {
    const x = -8.0 + k * 3.1 + (rnd() - 0.5) * 0.6;
    const z = 0.2 + (k % 2) * 2.6;
    if (Math.abs(x) < 1.8 && z > 3) continue;
    const col = BRIGHT[k % 6];
    b.cylinder(x, z, 0.12, 2.3, 0.04, 0.04, 5, rgb('#f2f0e8'));
    b.cylinder(x, z, 2.05, 2.45, 1.45, 0.08, 8, col, true);
    for (const s of [-1, 1]) {
      b.box([x + s * 0.75 - 0.32, 0.3, z - 0.95], [x + s * 0.75 + 0.32, 0.38, z + 0.75], rgb('#f2f0e8'), col);
      b.box([x + s * 0.75 - 0.32, 0.38, z - 0.95], [x + s * 0.75 + 0.32, 0.8, z - 0.82], col);
    }
  }
  // rowing boats: two pulled up on the sand, one tied to the jetty
  const boat = (x: number, y: number, z: number, ry: number, col: RGB): void => {
    b.push(M().makeTranslation(x, y, z).multiply(M().makeRotationY(ry)));
    b.surf = SURF.paint;
    b.box([-0.62, 0, -1.6], [0.62, 0.16, 1.5], scaleRgb(col, 0.8), rgb('#c9b48a'));
    for (const s of [-1, 1]) b.box([s * 0.62 - 0.07, 0.1, -1.6], [s * 0.62 + 0.07, 0.52, 1.5], col);
    b.box([-0.62, 0.1, -1.72], [0.62, 0.52, -1.58], col);
    b.push(M().makeTranslation(0, 0, 1.5).multiply(M().makeRotationY(0.6)));
    b.box([-0.07, 0.1, 0], [0.07, 0.52, 0.86], col);
    b.pop();
    b.push(M().makeTranslation(0, 0, 1.5).multiply(M().makeRotationY(-0.6)));
    b.box([-0.07, 0.1, 0], [0.07, 0.52, 0.86], col);
    b.pop();
    b.surf = SURF.boards;
    for (const zz of [-0.7, 0.5]) b.box([-0.6, 0.36, zz - 0.14], [0.6, 0.42, zz + 0.14], BENCH);
    b.surf = SURF.plain;
    for (const s of [-1, 1]) b.beam([s * 0.3, 0.5, -0.2], [s * 1.5, 0.62, 0.5], 0.03, rgb('#b08a58'));
    b.pop();
  };
  boat(-6.6, 0.14, 4.6, 0.5, BRIGHT[1]);
  boat(-4.2, 0.14, 4.9, 0.2, BRIGHT[3]);
  boat(-2.2, 0.02, 10.2, 1.45, BRIGHT[4]);
  // a lifeguard's high chair, a ring on its side
  b.surf = SURF.plain;
  for (const [x, z] of [[6.4, 3.4], [7.4, 3.4], [6.4, 4.4], [7.4, 4.4]]) b.beam([x, 0.1, z], [6.9 + (x - 6.9) * 0.5, 2.3, 3.9 + (z - 3.9) * 0.5], 0.05, rgb('#f2f0e8'));
  b.box([6.5, 2.3, 3.5], [7.3, 2.38, 4.3], rgb('#f2f0e8'));
  b.box([6.5, 2.38, 3.5], [7.3, 3.1, 3.58], BRIGHT[3]);
  b.surf = SURF.paint;
  b.wheel([7.45, 1.5, 3.9], [1, 0, 0], 0.34, 0.1, 10, BRIGHT[3], rgb('#f2f0e8'));
  flag(b, 8.6, -3.4, rgb('#2f8fbf'));
  b.surf = SURF.plain;
}

/** The start of a via ferrata: a hut that hires out harness and helmet, and a slab of rock with the first rungs and the wire on it. */
export function addFerrata(b: MeshBuilder, _rnd: () => number): void {
  // (the route itself, wire, pegs and iron steps up the rock, is drawn on the mountain: see rides.ts)
  // the hut, helmets on pegs along its wall, a board with the route
  hut(b, -6.6, 2.6, 3.6, 3.0, 2.3, 0.9, TIMBER[3], ROOF[0]);
  b.surf = SURF.paint;
  for (let k = 0; k < 5; k++) b.box([-4.4 + k * 0.16, 1.3, 3.5 - k * 0.2], [-4.12 + k * 0.16, 1.56, 3.78 - k * 0.2], BRIGHT[(k * 3) % 6]);
  board(b, 5.4, 2.4, -0.7, 2.6, rgb('#3a2d22'));
  b.surf = SURF.boards;
  b.box([1.2, 0.45, 3.6], [3.0, 0.52, 4.1], BENCH, BENCH, 0.4);
  b.surf = SURF.plain;
  for (const x of [1.35, 2.85]) b.box([x - 0.05, 0, 3.65], [x + 0.05, 0.45, 4.05], BEAM);
  flag(b, 6.8, -1.0, BRIGHT[3]);
}

/** A zip line: a steel tower with a roofed platform and stairs, two wires running out and down from it, someone on their way. */
export function addZip(b: MeshBuilder, _rnd: () => number): void {
  const steel = rgb('#59636d');
  // the tower
  b.surf = SURF.steel;
  for (const [x, z] of [[-1.8, -1.8], [1.8, -1.8], [1.8, 1.8], [-1.8, 1.8]]) b.box([x - 0.12, -1.5, z - 0.12], [x + 0.12, 9.6, z + 0.12], steel);
  for (const y of [2.6, 5.2]) {
    b.beam([-1.8, y - 2.6, -1.8], [1.8, y, -1.8], 0.05, steel);
    b.beam([1.8, y - 2.6, -1.8], [1.8, y, 1.8], 0.05, steel);
    b.beam([-1.8, y, 1.8], [-1.8, y - 2.6, -1.8], 0.05, steel);
  }
  b.surf = SURF.boards;
  b.box([-2.3, 6.6, -2.3], [2.3, 6.75, 3.0], DECK, DECK, 0.3);
  b.surf = SURF.steel;
  for (const s of [-1, 1]) b.box([s * 2.25 - 0.03, 7.75, -2.3], [s * 2.25 + 0.03, 7.82, 3.0], steel);
  b.box([-2.25, 7.75, -2.33], [2.25, 7.82, -2.27], steel);
  for (let k = 0; k <= 5; k++) for (const s of [-1, 1]) b.box([s * 2.25 - 0.03, 6.75, -2.3 + k * 1.06 - 0.03], [s * 2.25 + 0.03, 7.8, -2.3 + k * 1.06 + 0.03], steel);
  b.surf = SURF.roof;
  b.push(M().makeTranslation(0, 9.6, 0));
  b.box([-2.7, 0, -2.7], [2.7, 0.14, 2.7], ROOF[2], ROOF[2], 0.8);
  b.pop();
  // stairs up the back in two flights
  b.surf = SURF.steel;
  for (let k = 0; k < 12; k++) b.box([-3.4, k * 0.28, -2.2 + k * 0.36], [-2.3, k * 0.28 + 0.06, -1.9 + k * 0.36], steel);
  for (let k = 0; k < 12; k++) b.box([-3.4 + 0.0, 3.36 + k * 0.28, 2.1 - k * 0.36], [-2.3, 3.42 + k * 0.28, 2.4 - k * 0.36], steel);
  b.box([-3.4, 3.3, 2.1], [-2.3, 3.36, 3.0], steel);
  // where the wires are made fast, and their stays down the back of the tower
  // (the wires themselves, out to the landing, are drawn where they really run: see rides.ts)
  b.box([-1.5, 9.1, 2.05], [1.5, 9.32, 2.35], steel);
  for (const s of [-1, 1]) {
    b.beam([s * 1.2, 9.2, 2.2], [s * 1.2, 9.4, -1.5], 0.03, RAIL);
    b.beam([s * 1.2, 9.4, -1.5], [s * 2.6, -0.4, -7.5], 0.03, RAIL);
  }
  // someone on the platform, clipped on and waiting to go
  b.surf = SURF.plain;
  b.box([0.95, 6.75, 0.7], [1.4, 7.55, 1.05], DARK);
  b.box([0.92, 7.55, 0.66], [1.43, 8.3, 1.1], BRIGHT[1], BRIGHT[1]);
  b.box([1.02, 8.3, 0.74], [1.33, 8.6, 1.04], BRIGHT[2]);
  b.beam([1.18, 8.2, 0.9], [1.2, 9.15, 2.1], 0.014, ROPE);
  // ticket hut at the foot, a board, flags
  hut(b, 5.4, -2.6, 3.2, 2.8, 2.3, -0.5, TIMBER[1], ROOF[2]);
  board(b, 5.6, 2.6, -0.9, 2.2, rgb('#24303a'));
  flag(b, -5.0, 2.4, BRIGHT[0]);
  b.surf = SURF.plain;
}
