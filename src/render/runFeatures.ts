import * as THREE from 'three/webgpu';
import { World } from '../gen/terrain';
import { raceCourse } from '../sim/race';
import { RUN_STEP, Run } from '../sim/resort';
import { BEAM, BUILDING_SCALE, SNOW } from './buildings';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';

/**
 * What is laid out on a run: the kickers, rails and boxes of a snow park down one side of it;
 * the hoops, waves and painted animals of a children's slope; the start hut, gates and finish
 * of a race course; the lanterns and the sledge racks of an evening toboggan run. Everything
 * is stood on the run where it lies, turned the way the run falls. What is made of snow goes
 * with the snow.
 */
export interface RunFeatures {
  group: THREE.Group;
  /** the runs, or what is laid out on them, changed */
  sync(runs: Run[]): void;
}

const S = BUILDING_SCALE;
const M = () => new THREE.Matrix4();
const BRIGHT = ['#e2622a', '#2f8fbf', '#e8b92e', '#c8402f', '#3aa06a', '#8a4fb0'].map(rgb);
const STEEL = rgb('#8f979e');
const DARK = rgb('#2b3036');
const CREAM = rgb('#f4e9c8');
const LAMP = rgb('#f3e2b4');
const PACKED = SNOW;

interface Spot {
  x: number;
  y: number;
  z: number;
  /** the way the run falls here, level, and how steeply (radians) */
  dx: number;
  dz: number;
  fall: number;
}

/** A shape of packed snow: a ramp up to a lip of height h over length len, w wide, starting at z0. */
function wedge(b: MeshBuilder, w: number, z0: number, len: number, h: number): void {
  const z1 = z0 + len;
  b.quad([-w / 2, 0, z0], [w / 2, 0, z0], [w / 2, h, z1], [-w / 2, h, z1], PACKED, [0, 1, -0.4], 1);
  b.quad([-w / 2, -0.4, z1], [w / 2, -0.4, z1], [w / 2, h, z1], [-w / 2, h, z1], scaleRgb(PACKED, 0.84), [0, 0, 1]);
  for (const s of [-1, 1]) b.tri([(s * w) / 2, -0.4, z0], [(s * w) / 2, -0.4, z1], [(s * w) / 2, h, z1], scaleRgb(PACKED, 0.9), scaleRgb(PACKED, 0.9), scaleRgb(PACKED, 0.9), [s, 0, 0]);
}

/** A mound of packed snow to land on: up over `rise`, down over `fall`. */
function mound(b: MeshBuilder, w: number, z0: number, rise: number, fall: number, h: number): void {
  const z1 = z0 + rise;
  const z2 = z1 + fall;
  b.quad([-w / 2, -0.3, z0], [w / 2, -0.3, z0], [w / 2, h, z1], [-w / 2, h, z1], PACKED, [0, 1, -0.5], 1);
  b.quad([-w / 2, h, z1], [w / 2, h, z1], [w / 2, -0.3, z2], [-w / 2, -0.3, z2], PACKED, [0, 1, 0.3], 1);
  for (const s of [-1, 1]) b.tri([(s * w) / 2, -0.3, z0], [(s * w) / 2, -0.3, z2], [(s * w) / 2, h, z1], scaleRgb(PACKED, 0.9), scaleRgb(PACKED, 0.9), scaleRgb(PACKED, 0.9), [s, 0, 0]);
}

/** Two posts and a banner between them, across the way. */
function arch(b: MeshBuilder, half: number, h: number, col: RGB, lit = 0.5): void {
  b.surf = SURF.steel;
  for (const s of [-1, 1]) b.box([s * half - 0.09, -1, -0.09], [s * half + 0.09, h, 0.09], STEEL);
  b.surf = SURF.paint;
  b.box([-half - 0.1, h - 0.9, -0.07], [half + 0.1, h, 0.07], col);
  for (const s of [-1, 1]) b.box([-half + 0.4, h - 0.7, s * 0.07], [half - 0.4, h - 0.2, s * 0.1], CREAM, CREAM, 0, lit);
  b.forceSnow = 2;
  b.surf = SURF.plain;
  b.box([-half - 0.1, h, -0.09], [half + 0.1, h + 0.2, 0.09], SNOW);
  b.forceSnow = null;
}

/** A half hoop across the way, of straight pieces. */
function hoop(b: MeshBuilder, r: number, col: RGB): void {
  b.surf = SURF.paint;
  const n = 8;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI;
    const a1 = ((k + 1) / n) * Math.PI;
    b.beam([Math.cos(a0) * r, Math.sin(a0) * r - 0.2, 0], [Math.cos(a1) * r, Math.sin(a1) * r - 0.2, 0], 0.08, col);
  }
}

/** A painted animal on a foot, facing up the run to meet whoever comes down. */
function animal(b: MeshBuilder, which: number): void {
  b.surf = SURF.paint;
  const t = 0.05;
  if (which % 3 === 0) {
    const brown = rgb('#8a5a35');
    b.box([-0.5, 0.1, -t], [0.5, 1.25, t], brown);
    b.box([-0.36, 1.25, -t], [0.36, 1.85, t], brown);
    for (const s of [-1, 1]) b.box([s * 0.34 - 0.13, 1.8, -t], [s * 0.34 + 0.13, 2.04, t], brown);
    b.box([-0.3, 0.3, -t - 0.02], [0.3, 1.0, -t], rgb('#e3c9a0'));
    b.box([-0.14, 1.38, -t - 0.02], [0.14, 1.58, -t], rgb('#e3c9a0'));
    b.box([-0.4, 1.17, -t - 0.03], [0.4, 1.31, t + 0.01], BRIGHT[3]);
  } else if (which % 3 === 1) {
    const white = rgb('#f1ece2');
    b.box([-0.36, 0.1, -t], [0.36, 1.05, t], white);
    b.box([-0.28, 1.05, -t], [0.28, 1.55, t], white);
    for (const s of [-1, 1]) b.box([s * 0.15 - 0.08, 1.5, -t], [s * 0.15 + 0.08, 2.3, t], white);
    for (const s of [-1, 1]) b.box([s * 0.15 - 0.035, 1.6, -t - 0.02], [s * 0.15 + 0.035, 2.2, -t], rgb('#e9a7a0'));
    b.box([-0.3, 0.96, -t - 0.03], [0.3, 1.1, t + 0.01], BRIGHT[1]);
  } else {
    const coat = rgb('#27303a');
    b.box([-0.4, 0.1, -t], [0.4, 1.35, t], coat);
    b.box([-0.3, 1.35, -t], [0.3, 1.8, t], coat);
    b.box([-0.26, 0.2, -t - 0.02], [0.26, 1.2, -t], rgb('#f1ece2'));
    b.box([-0.1, 1.44, -t - 0.06], [0.1, 1.52, -t], rgb('#e8a22e'));
    b.box([-0.32, 1.76, -t - 0.03], [0.32, 1.98, t + 0.01], BRIGHT[0]);
  }
  b.surf = SURF.plain;
  b.box([-0.3, -0.3, -0.2], [0.3, 0.1, 0.2], BEAM);
}

/** A lantern on a post: lit after dusk. */
function lantern(b: MeshBuilder): void {
  b.surf = SURF.plain;
  b.box([-0.06, -0.8, -0.06], [0.06, 2.3, 0.06], BEAM);
  b.beam([0, 2.25, 0], [0.5, 2.5, 0], 0.035, BEAM);
  b.surf = SURF.steel;
  b.box([0.34, 2.02, -0.16], [0.66, 2.1, 0.16], DARK);
  b.box([0.3, 2.42, -0.2], [0.7, 2.5, 0.2], DARK, DARK, 0.7);
  b.surf = SURF.plain;
  b.box([0.38, 2.1, -0.12], [0.62, 2.42, 0.12], LAMP, LAMP, 0, 1);
}

/** A rack of wooden sledges stood on end. */
function sledgeRack(b: MeshBuilder, n: number): void {
  const w = n * 0.62 + 0.3;
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.box([(s * w) / 2 - 0.06, -0.6, -0.06], [(s * w) / 2 + 0.06, 1.5, 0.06], BEAM);
  b.box([-w / 2, 1.38, -0.05], [w / 2, 1.5, 0.05], BEAM);
  b.box([-w / 2, 0.1, -0.05], [w / 2, 0.2, 0.05], BEAM);
  const wood = rgb('#c79a5e');
  for (let k = 0; k < n; k++) {
    const x = -w / 2 + 0.45 + k * 0.62;
    b.surf = SURF.boards;
    for (const s of [-1, 1]) {
      b.beam([x + s * 0.2, 0.15, 0.22], [x + s * 0.2, 1.7, 0.1], 0.03, wood);
      b.beam([x + s * 0.2, 1.7, 0.1], [x + s * 0.2, 1.95, 0.3], 0.03, wood);
    }
    for (let q = 0; q < 4; q++) b.box([x - 0.22, 0.35 + q * 0.34, 0.2 - q * 0.027], [x + 0.22, 0.45 + q * 0.34, 0.24 - q * 0.027], scaleRgb(wood, 1.08));
    b.surf = SURF.paint;
    b.box([x - 0.22, 1.5, 0.11], [x + 0.22, 1.6, 0.15], BRIGHT[k % BRIGHT.length]);
  }
  b.surf = SURF.plain;
}

/** A board on two posts with a pale lit panel. */
function board(b: MeshBuilder, w: number, col: RGB): void {
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.box([s * (w / 2 - 0.08) - 0.06, -0.8, -0.06], [s * (w / 2 - 0.08) + 0.06, 2.4, 0.06], BEAM);
  b.surf = SURF.paint;
  b.box([-w / 2, 1.35, -0.05], [w / 2, 2.3, 0.05], col);
  for (const s of [-1, 1]) b.box([-w / 2 + 0.15, 1.5, s * 0.05], [w / 2 - 0.15, 2.15, s * 0.08], CREAM, CREAM, 0, 0.5);
  b.surf = SURF.plain;
}

export function createRunFeatures(world: World, material: THREE.Material): RunFeatures {
  const group = new THREE.Group();
  let mesh: THREE.Mesh | null = null;
  let key = '';

  /** The place `s` metres down a run from its top and `off` metres to the right of its middle, looking down it. */
  const spot = (r: Run, s: number, off: number): Spot => {
    const f = Math.max(0, Math.min(r.count - 1.001, s / RUN_STEP));
    const i = Math.floor(f);
    const t = f - i;
    const a = Math.max(0, i - 1);
    const c = Math.min(r.count - 1, i + 2);
    let dx = r.line[c * 3] - r.line[a * 3];
    let dz = r.line[c * 3 + 2] - r.line[a * 3 + 2];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const x = r.line[i * 3] + (r.line[i * 3 + 3] - r.line[i * 3]) * t + dz * off;
    const z = r.line[i * 3 + 2] + (r.line[i * 3 + 5] - r.line[i * 3 + 2]) * t - dx * off;
    const y = world.heightAt(x, z);
    return { x, y, z, dx, dz, fall: Math.atan2(y - world.heightAt(x + dx * 4, z + dz * 4), 4) };
  };
  /** Stand what follows at a spot: +z down the run, +x to its right; `lie`: tipped to lie on the slope; `turn`: turned on the spot. */
  const stand = (b: MeshBuilder, p: Spot, lie = false, turn = 0): void => {
    const m = M().makeTranslation(p.x, p.y, p.z).multiply(M().makeRotationY(Math.atan2(p.dx, p.dz)));
    if (lie) m.multiply(M().makeRotationX(p.fall));
    if (turn) m.multiply(M().makeRotationY(turn));
    b.push(m.multiply(M().makeScale(S, S, S)));
  };

  const park = (b: MeshBuilder, r: Run): void => {
    const len = (r.count - 1) * RUN_STEP;
    const from = Math.max(20, len * 0.1);
    const to = Math.min(len - 20, from + 420);
    const lane = r.width * 0.24;
    // the way in: an arch over the park's lane, and a board that says what is in it
    stand(b, spot(r, from - 8, lane));
    arch(b, 3.3, 3.7, BRIGHT[0], 0.6);
    b.pop();
    stand(b, spot(r, from - 8, r.width / 2 + 2.5), false, -0.5);
    board(b, 1.9, BRIGHT[0]);
    b.pop();
    let k = 0;
    for (let s = from + 6; s < to - 18; s += 30, k++) {
      const what = k % 3;
      // (two lines, side by side: the big things down the outside, the small ones inside them)
      stand(b, spot(r, s, lane + (what === 0 ? 1.5 : -3.0)), true);
      if (what === 0) {
        // a kicker and the mound to land on
        b.forceSnow = 2;
        b.surf = SURF.plain;
        wedge(b, 3.6, 0, 5.4, 1.55);
        mound(b, 4.8, 8.2, 2.4, 6.5, 1.1);
        b.forceSnow = null;
        // the lip is dyed so it shows in flat light, and a marker stands either side of it
        b.surf = SURF.paint;
        b.box([-1.8, 1.5, 5.2], [1.8, 1.58, 5.42], BRIGHT[1]);
        for (const sx of [-1, 1]) b.box([sx * 2.1 - 0.05, -0.4, 5.3], [sx * 2.1 + 0.05, 2.0, 5.4], BRIGHT[0]);
      } else if (what === 1) {
        // a rail on three legs, a little ramp of snow up to it
        b.forceSnow = 2;
        b.surf = SURF.plain;
        wedge(b, 1.6, -2.2, 2.0, 0.5);
        b.forceSnow = null;
        b.surf = SURF.steel;
        const col = BRIGHT[(k + r.id) % BRIGHT.length];
        b.beam([0, 0.62, 0], [0, 0.62, 6.4], 0.06, col);
        for (const z of [0.2, 3.2, 6.2]) {
          b.box([-0.05, -0.5, z - 0.05], [0.05, 0.6, z + 0.05], STEEL);
          b.box([-0.3, -0.02, z - 0.06], [0.3, 0.05, z + 0.06], STEEL);
        }
      } else {
        // a box to slide along, with its own ramp
        b.forceSnow = 2;
        b.surf = SURF.plain;
        wedge(b, 1.8, -2.4, 2.2, 0.55);
        b.forceSnow = null;
        const col = BRIGHT[(k + r.id + 2) % BRIGHT.length];
        b.surf = SURF.paint;
        b.box([-0.5, -0.4, 0], [0.5, 0.6, 5.6], col, rgb('#e9edf0'), 0.2);
        b.box([-0.53, 0.52, 0], [0.53, 0.62, 5.6], rgb('#d9dde0'), rgb('#e9edf0'));
      }
      b.pop();
    }
    // poles with a pennant down the inside of the lane, so nobody strays into it
    for (let s = from; s < to; s += 26) {
      stand(b, spot(r, s, lane - 4.6));
      b.surf = SURF.paint;
      b.box([-0.035, -0.5, -0.035], [0.035, 1.9, 0.035], BRIGHT[0]);
      b.tri([0.03, 1.85, 0], [0.03, 1.45, 0], [0.6, 1.65, 0], BRIGHT[0], BRIGHT[0], BRIGHT[0], [0, 0, 1]);
      b.tri([0.03, 1.45, 0], [0.03, 1.85, 0], [0.6, 1.65, 0], BRIGHT[0], BRIGHT[0], BRIGHT[0], [0, 0, -1]);
      b.pop();
    }
  };

  const kids = (b: MeshBuilder, r: Run): void => {
    const len = (r.count - 1) * RUN_STEP;
    const from = Math.max(10, len * 0.08);
    const to = len - 12;
    // a gate of three hoops at the top
    stand(b, spot(r, from - 4, 0));
    hoop(b, 2.6, BRIGHT[3]);
    hoop(b, 2.35, BRIGHT[2]);
    hoop(b, 2.1, BRIGHT[1]);
    b.pop();
    let k = 0;
    for (let s = from + 10; s < to; s += 19, k++) {
      const side = k % 2 ? 1 : -1;
      const off = side * r.width * 0.2;
      const what = k % 4;
      if (what === 0) {
        // a hoop to ski through, an animal beside it
        stand(b, spot(r, s, off));
        hoop(b, 1.5, BRIGHT[(k + 4) % BRIGHT.length]);
        b.pop();
        stand(b, spot(r, s + 1, off + side * 2.6), false, side * 0.4);
        animal(b, k + r.id);
        b.pop();
      } else if (what === 1) {
        // three waves of snow to ride over
        stand(b, spot(r, s, off), true);
        b.forceSnow = 2;
        b.surf = SURF.plain;
        for (let q = 0; q < 3; q++) mound(b, 3.0, q * 3.1, 1.4, 1.5, 0.5);
        b.forceSnow = null;
        b.pop();
      } else if (what === 2) {
        // toadstools to turn round
        for (let q = 0; q < 4; q++) {
          stand(b, spot(r, s + q * 3.4, off + (q % 2 ? 1.3 : -1.3)));
          b.surf = SURF.paint;
          b.cylinder(0, 0, -0.4, 0.62, 0.14, 0.12, 6, rgb('#f1ece2'));
          b.cylinder(0, 0, 0.62, 1.0, 0.46, 0.1, 8, BRIGHT[q % 2 ? 3 : 0], true, 0.3);
          b.pop();
        }
      } else {
        // an animal at the edge, waving them on
        stand(b, spot(r, s, side * (r.width / 2 - 1.5)), false, side * 0.7);
        animal(b, k + r.id + 1);
        b.pop();
      }
    }
  };

  const race = (b: MeshBuilder, r: Run): void => {
    // (where the course lies is the race's to say: the racers go round these same gates)
    const course = raceCourse(r.count, r.width);
    const { top, finish, mid, swing } = course;
    // the start: a hut, and the wand across its door
    stand(b, spot(r, top - 3, mid));
    b.surf = SURF.boards;
    b.box([-1.5, -0.8, -2.6], [1.5, 2.3, -0.4], rgb('#855838'), rgb('#6a4631'));
    b.surf = SURF.paint;
    b.box([-1.7, 2.3, -2.8], [1.7, 2.5, 0.5], BRIGHT[3], BRIGHT[3]);
    b.forceSnow = 2;
    b.surf = SURF.plain;
    b.box([-1.6, 2.5, -2.7], [1.6, 2.82, 0.4], scaleRgb(SNOW, 0.86), SNOW);
    b.forceSnow = null;
    b.surf = SURF.steel;
    for (const s of [-1, 1]) b.box([s * 0.6 - 0.04, -0.5, 0.3], [s * 0.6 + 0.04, 1.0, 0.38], STEEL);
    b.beam([-0.6, 0.75, 0.34], [0.5, 0.75, 0.34], 0.02, BRIGHT[2]);
    b.surf = SURF.plain;
    b.box([1.1, 1.3, -0.42], [1.4, 1.6, -0.3], LAMP, DARK, 0, 1);
    b.pop();
    // the gates: a panel between two poles, red then blue, swinging from side to side
    for (const { s, side } of course.gates) {
      stand(b, spot(r, s, mid + side * swing));
      const col = side > 0 ? BRIGHT[1] : BRIGHT[3];
      b.surf = SURF.paint;
      for (const x of [-0.42, 0.42]) b.box([x - 0.03, -0.6, -0.03], [x + 0.03, 1.85, 0.03], col);
      b.box([-0.42, 1.05, -0.012], [0.42, 1.75, 0.012], col);
      b.pop();
      // (and the turning pole a gate's width outside it)
      stand(b, spot(r, s, mid + side * (swing + 3.4)));
      b.surf = SURF.paint;
      b.box([-0.03, -0.6, -0.03], [0.03, 1.85, 0.03], col);
      b.pop();
    }
    // the finish: an arch with the clock on it, and netting down both sides of the run-out
    stand(b, spot(r, finish, mid));
    arch(b, 4.6, 3.9, BRIGHT[3], 0.7);
    b.surf = SURF.paint;
    for (let q = 0; q < 8; q++) b.box([-4.4 + q * 1.1, 2.75, -0.08], [-3.85 + q * 1.1, 3.0, 0.08], q % 2 ? DARK : rgb('#f4f1ea'));
    b.surf = SURF.plain;
    b.box([5.2, 1.5, -0.1], [7.0, 2.6, 0.1], DARK);
    for (const s of [-1, 1]) b.box([5.35, 1.7, s * 0.1], [6.85, 2.4, s * 0.13], rgb('#ffcf7a'), rgb('#ffcf7a'), 0, 1);
    b.box([6.04, -0.6, -0.06], [6.16, 1.5, 0.06], STEEL);
    b.pop();
    for (const side of [-1, 1]) {
      for (let q = 0; q < 4; q++) {
        const a = spot(r, finish + 3 + q * 4.5, mid + side * 5.2);
        const c = spot(r, finish + 3 + (q + 1) * 4.5, mid + side * 5.2);
        b.surf = SURF.paint;
        b.box([a.x - 0.05, a.y - 0.5, a.z - 0.05], [a.x + 0.05, a.y + 1.7, a.z + 0.05], BRIGHT[0]);
        for (const f of [0.5, 1.05, 1.6]) b.beam([a.x, a.y + f, a.z], [c.x, c.y + f, c.z], 0.035, BRIGHT[0]);
        b.beam([a.x, a.y + 0.5, a.z], [c.x, c.y + 1.6, c.z], 0.02, BRIGHT[0]);
        b.beam([a.x, a.y + 1.6, a.z], [c.x, c.y + 0.5, c.z], 0.02, BRIGHT[0]);
      }
    }
  };

  const sled = (b: MeshBuilder, r: Run): void => {
    const len = (r.count - 1) * RUN_STEP;
    // lanterns down both edges, turn and turn about: on the piste's own edge, clear of the trees
    const edge = Math.max(3, r.width / 2 - 1.4);
    let k = 0;
    for (let s = 14; s < len - 8; s += 20, k++) {
      const side = k % 2 ? 1 : -1;
      stand(b, spot(r, s, side * edge), false, side > 0 ? Math.PI : 0);
      lantern(b);
      b.pop();
    }
    // sledges to take at the top and to leave at the bottom, and a board at each
    for (const [s, n] of [[6, 6], [len - 6, 4]] as [number, number][]) {
      stand(b, spot(r, s, -(edge - 1.2)), false, Math.PI / 2);
      sledgeRack(b, n);
      b.pop();
      stand(b, spot(r, s + (s < 20 ? 5 : -5), -(edge - 0.6)), false, Math.PI / 2 + 0.3);
      board(b, 1.7, BRIGHT[4]);
      b.pop();
    }
  };

  return {
    group,
    sync(runs) {
      const with_ = runs.filter((r) => r.feature && !r.trail && r.count >= 4);
      const k = with_.map((r) => `${r.id}:${r.feature}:${r.count}:${r.width.toFixed(1)}:${r.line[0].toFixed(1)},${r.line[2].toFixed(1)},${r.line[r.count * 3 - 3].toFixed(1)},${r.line[r.count * 3 - 1].toFixed(1)}`).join(';');
      if (k === key) return;
      key = k;
      if (mesh) {
        group.remove(mesh);
        mesh.geometry.dispose();
        mesh = null;
      }
      if (!with_.length) return;
      const b = new MeshBuilder();
      for (const r of with_) {
        if (r.feature === 'park') park(b, r);
        else if (r.feature === 'kids') kids(b, r);
        else if (r.feature === 'race') race(b, r);
        else sled(b, r);
      }
      mesh = new THREE.Mesh(b.build(), material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
    },
  };
}
