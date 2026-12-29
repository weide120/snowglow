import * as THREE from 'three/webgpu';
import { World } from '../gen/terrain';
import { Building, BuildingPlan } from '../sim/resort';
import { BridgeSpan, CoasterTrack, FerrataRoute, ZipLine, bridgeAt, bridgeSpan, coasterTrack, ferrataRoute, zipAt, zipLine } from '../sim/rides';
import { DECK } from './lodgeParts';
import { MeshBuilder, RGB, SURF, V3, rgb, scaleRgb } from './meshBuilder';

/**
 * The long parts of three attractions, drawn where they really run: the rail of an alpine
 * coaster up the hillside behind its station and back down in bends, with sleds going round
 * it; the wires of a zip line from its tower to a landing down the hill, with people coming
 * down them; and the wire and iron steps of a via ferrata up the rock it stands under, with
 * climbers on it. All are worked out from where the thing stands and the ground as it is, the
 * same way the planner works them out. Nothing goes round empty: a sled sets off, someone
 * leaves the tower, a climber starts up the rock, once for each visitor who has gone in.
 */
export interface Rides {
  group: THREE.Group;
  /** the buildings as they stand; `ground` changes whenever the ground has been moved */
  sync(buildings: Building[], ground: number): void;
  /** while one is being placed: where its rail or wire would run (red where it may not) */
  preview(plan: BuildingPlan | null): void;
  /** `dt` in game seconds as they are shown; `visited`: how many have gone in at a ride so far today, by the building's number */
  update(dt: number, visited: (id: number) => number): void;
}

const RAIL = rgb('#c9ced3');
const POST = rgb('#6d7780');
const DARK = rgb('#2b3036');
const STEEL = rgb('#59636d');
const ROPE = rgb('#d8c9a0');
/** a steel rope against sky and meadow: dark, as a lift's is */
const WIRE = rgb('#30363c');
const GHOST = rgb('#f4f1ea');
const BAD = rgb('#ff5a4d');
const BRIGHT = ['#e2622a', '#2f8fbf', '#e8b92e', '#c8402f', '#3aa06a', '#8a4fb0'].map(rgb);
const SKIN = rgb('#e3b08a');
const M = () => new THREE.Matrix4();

/** A sled with someone in it. Runs toward +z; origin on the rail under its middle. */
function buildSled(col: RGB, jacket: RGB): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.surf = SURF.paint;
  b.box([-0.33, 0.1, -0.72], [0.33, 0.36, 0.78], col, scaleRgb(col, 1.1));
  b.box([-0.33, 0.36, -0.72], [0.33, 0.9, -0.56], col);
  b.box([-0.26, 0.36, 0.62], [0.26, 0.5, 0.78], scaleRgb(col, 0.8));
  b.surf = SURF.plain;
  b.box([-0.21, 0.36, -0.54], [0.21, 0.98, -0.22], jacket);
  b.box([-0.14, 0.98, -0.5], [0.14, 1.24, -0.24], rgb('#f2f0e8'));
  b.box([-0.12, 1.0, -0.26], [0.12, 1.16, -0.22], SKIN);
  b.box([-0.2, 0.36, -0.22], [0.2, 0.54, 0.5], DARK);
  for (const s of [-1, 1]) {
    b.box([s * 0.37 - 0.025, 0.3, 0.02], [s * 0.37 + 0.025, 0.7, 0.09], DARK);
    b.beam([s * 0.2, 0.86, -0.36], [s * 0.37, 0.68, 0.05], 0.045, jacket);
  }
  return b.build();
}

/** Someone on the rock, facing it (+z), hands up on the wire. Origin at the feet. */
function buildClimber(col: RGB, helmet: RGB, pack: RGB): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.surf = SURF.plain;
  b.box([-0.16, 0, -0.1], [0.16, 0.8, 0.12], DARK);
  b.box([-0.22, 0.8, -0.14], [0.22, 1.45, 0.14], col, col);
  b.box([-0.17, 0.9, -0.32], [0.17, 1.36, -0.14], pack);
  b.box([-0.13, 1.45, -0.13], [0.13, 1.72, 0.13], helmet);
  for (const s of [-1, 1]) b.beam([s * 0.24, 1.36, 0.04], [s * 0.2, 1.78, 0.42], 0.05, col);
  return b.build();
}

/** Someone coming down a zip wire, hanging in a harness under the trolley. Travels toward +z; origin on the wire. */
function buildRider(col: RGB, helmet: RGB): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.surf = SURF.plain;
  b.box([-0.09, -0.16, -0.22], [0.09, 0.06, 0.22], DARK);
  b.beam([0, -0.14, 0], [0, -1.12, 0], 0.02, ROPE);
  b.box([-0.24, -2.0, -0.3], [0.24, -1.1, 0.25], col, col);
  b.box([-0.2, -2.25, 0.1], [0.2, -1.95, 0.95], DARK);
  b.box([-0.15, -1.1, -0.2], [0.15, -0.8, 0.1], helmet);
  for (const s of [-1, 1]) b.beam([s * 0.22, -1.2, 0], [s * 0.05, -0.5, 0], 0.045, col);
  return b.build();
}

interface CoasterRide {
  id: number;
  open: boolean;
  track: CoasterTrack;
  /** seconds from the station to each sample, and for the whole lap with the wait at the platform */
  at: Float32Array;
  lap: number;
  sleds: THREE.Mesh[];
}

interface ZipRide {
  id: number;
  open: boolean;
  line: ZipLine;
  /** the way the wire runs, and across it */
  dx: number;
  dz: number;
  riders: { mesh: THREE.Mesh; side: number; offset: number }[];
  /** how long the ride takes, and the round with the wait for the next */
  span: number;
  round: number;
}

interface FerrataRide {
  id: number;
  open: boolean;
  route: FerrataRoute;
  /** metres up the route to each point */
  at: Float32Array;
  climbers: THREE.Mesh[];
}

export function createRides(world: World, material: THREE.Material): Rides {
  const group = new THREE.Group();
  const sledGeos = BRIGHT.slice(0, 5).map((c, i) => buildSled(c, BRIGHT[(i + 2) % 6]));
  const riderGeos = BRIGHT.slice(0, 4).map((c, i) => buildRider(c, BRIGHT[(i + 3) % 6]));
  const climberGeos = BRIGHT.slice(0, 4).map((c, i) => buildClimber(c, BRIGHT[(i + 2) % 6], BRIGHT[(i + 4) % 6]));
  let fixed: THREE.Mesh | null = null;
  let ghost: THREE.Mesh | null = null;
  let ghostKey = '';
  let key = '';
  let coasters: CoasterRide[] = [];
  let zips: ZipRide[] = [];
  let ferratas: FerrataRide[] = [];
  let clock = 0;
  /** laps owed to each ride (one for each visitor who has gone in), and how many it had had at the last look */
  const owed = new Map<number, number>();
  const counted = new Map<number, number>();
  /** each sled, rider and climber: the lap it is on, and whether it set off on it with someone */
  const laps = new WeakMap<THREE.Mesh, { lap: number; on: boolean }>();
  /** Does this one go round on lap number `lap` of ride `id`? It sets off only if someone is owed the ride, and then finishes what it began. */
  const sets = (m: THREE.Mesh, id: number, lap: number): boolean => {
    let rec = laps.get(m);
    if (!rec) {
      // (first seen part-way round: it waits for its next start)
      laps.set(m, (rec = { lap, on: false }));
      return false;
    }
    if (rec.lap !== lap) {
      rec.lap = lap;
      const due = owed.get(id) ?? 0;
      rec.on = due > 0;
      if (rec.on) owed.set(id, due - 1);
    }
    return rec.on;
  };

  const mesh = (b: MeshBuilder): THREE.Mesh => {
    const m = new THREE.Mesh(b.build(), material);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    return m;
  };

  /** Across the rail at a sample, level. */
  const across = (t: CoasterTrack, i: number): [number, number] => {
    const a = Math.max(0, i - 1);
    const c = Math.min(t.count - 1, i + 1);
    const tx = t.line[c * 3] - t.line[a * 3];
    const tz = t.line[c * 3 + 2] - t.line[a * 3 + 2];
    const l = Math.hypot(tx, tz) || 1;
    return [-tz / l, tx / l];
  };

  /** The rail: two tubes on sleepers, on posts where it stands clear of the ground, a haul cable up the climb. `tint`: the plain line shown while it is being placed. */
  const drawCoaster = (b: MeshBuilder, t: CoasterTrack, tint: RGB | null): void => {
    b.surf = SURF.steel;
    const half = tint ? 0.42 : 0.3;
    const r = tint ? 0.13 : 0.075;
    for (let i = 0; i < t.count - 1; i++) {
      const [ax, az] = across(t, i);
      const [bx, bz] = across(t, i + 1);
      const p: V3 = [t.line[i * 3], t.line[i * 3 + 1], t.line[i * 3 + 2]];
      const q: V3 = [t.line[i * 3 + 3], t.line[i * 3 + 4], t.line[i * 3 + 5]];
      for (const s of [-1, 1]) b.beam([p[0] + ax * half * s, p[1], p[2] + az * half * s], [q[0] + bx * half * s, q[1], q[2] + bz * half * s], r, tint ?? RAIL);
      if (tint) continue;
      b.beam([p[0] + ax * 0.44, p[1] - 0.09, p[2] + az * 0.44], [p[0] - ax * 0.44, p[1] - 0.09, p[2] - az * 0.44], 0.045, DARK);
      if (i < t.top) b.beam([p[0], p[1] - 0.03, p[2]], [q[0], q[1] - 0.03, q[2]], 0.022, DARK);
      if (i % 3 === 0) {
        const g = world.heightAt(p[0], p[2]);
        if (p[1] - g > 0.3) b.box([p[0] - 0.07, g - 0.6, p[2] - 0.07], [p[0] + 0.07, p[1] - 0.12, p[2] + 0.07], POST);
      }
    }
    if (tint) return;
    // catch fences on the outside of the tight bends on the way down
    b.surf = SURF.plain;
    for (let i = t.top + 4; i < t.count - 6; i += 2) {
      const a = i - 3;
      const c = i + 3;
      const ux = t.line[i * 3] - t.line[a * 3];
      const uz = t.line[i * 3 + 2] - t.line[a * 3 + 2];
      const vx = t.line[c * 3] - t.line[i * 3];
      const vz = t.line[c * 3 + 2] - t.line[i * 3 + 2];
      const turn = (ux * vz - uz * vx) / ((Math.hypot(ux, uz) || 1) * (Math.hypot(vx, vz) || 1));
      if (Math.abs(turn) < 0.38) continue;
      const [nx, nz] = across(t, i);
      const s = turn > 0 ? -1 : 1;
      const x = t.line[i * 3] + nx * s * 1.5;
      const z = t.line[i * 3 + 2] + nz * s * 1.5;
      const y = t.line[i * 3 + 1];
      b.box([x - 0.05, world.heightAt(x, z) - 0.4, z - 0.05], [x + 0.05, y + 1.1, z + 0.05], rgb('#c8402f'));
      if (i + 2 < t.count - 6) {
        const [mx, mz] = across(t, i + 2);
        const x2 = t.line[(i + 2) * 3] + mx * s * 1.5;
        const z2 = t.line[(i + 2) * 3 + 2] + mz * s * 1.5;
        const y2 = t.line[(i + 2) * 3 + 1];
        for (const h of [0.45, 1.0]) b.beam([x, y + h, z], [x2, y2 + h, z2], 0.03, rgb('#e8b92e'));
      }
    }
  };

  /** A suspension bridge: a deck of gratings hung between two ropes, hand ropes with netting, and the portal at the far side. */
  const drawBridge = (b: MeshBuilder, s: BridgeSpan, tint: RGB | null): void => {
    const len = Math.hypot(s.ex - s.ax, s.ez - s.az) || 1;
    const dx = (s.ex - s.ax) / len;
    const dz = (s.ez - s.az) / len;
    const nx = dz;
    const nz = -dx;
    const hw = 0.65;
    const edge = (t: number, side: number, up = 0): V3 => {
      const p = bridgeAt(s, t);
      return [p[0] + nx * hw * side, p[1] + up, p[2] + nz * hw * side];
    };
    if (tint) {
      const n = 16;
      for (let k = 0; k < n; k++) for (const side of [-1, 1]) b.beam(edge(k / n, side), edge((k + 1) / n, side), 0.16, tint);
      for (const side of [-1, 1]) b.beam(edge(1, side, -1.5), edge(1, side, 3.2), 0.2, tint);
      return;
    }
    const n = Math.max(14, Math.round(s.length / 2.1));
    const grate = rgb('#8c949b');
    for (let k = 0; k < n; k++) {
      const t0 = k / n;
      const t1 = (k + 1) / n;
      const a = edge(t0, -1);
      const c = edge(t0, 1);
      const d = edge(t1, 1);
      const e = edge(t1, -1);
      // the deck, seen from above and from the valley under it
      b.surf = SURF.steel;
      const col = k % 2 ? grate : scaleRgb(grate, 0.9);
      b.quad(a, c, d, e, col, [0, 1, 0], 0.25);
      b.quad([a[0], a[1] - 0.06, a[2]], [c[0], c[1] - 0.06, c[2]], [d[0], d[1] - 0.06, d[2]], [e[0], e[1] - 0.06, e[2]], scaleRgb(grate, 0.6), [0, -1, 0]);
      for (const side of [-1, 1]) {
        // the rope the deck lies on, the hand rope, and the netting between them
        b.beam(edge(t0, side, -0.05), edge(t1, side, -0.05), 0.045, WIRE);
        b.beam(edge(t0, side, 1.2), edge(t1, side, 1.2), 0.03, WIRE);
        b.beam(edge(t0, side, 0.6), edge(t1, side, 0.6), 0.012, WIRE);
        b.beam(edge(t0, side), edge(t0, side, 1.2), 0.014, WIRE);
        b.beam(edge(t0, side), edge(t1, side, 1.2), 0.008, WIRE);
        b.beam(edge(t0, side, 1.2), edge(t1, side), 0.008, WIRE);
      }
      // a cross-beam under every other grating
      if (k % 2 === 0) b.beam(edge(t0, -1.15, -0.1), edge(t0, 1.15, -0.1), 0.04, STEEL);
    }
    // the far side: the portal the ropes run over, their anchors behind it, a rail off the deck
    const gy = world.heightAt(s.ex, s.ez);
    b.push(M().makeTranslation(s.ex, gy, s.ez).multiply(M().makeRotationY(Math.atan2(dx, dz))));
    const top = s.ey - gy;
    b.surf = SURF.steel;
    for (const side of [-1, 1]) {
      b.box([side * 1.15 - 0.15, -2, -0.15], [side * 1.15 + 0.15, top + 4.4, 0.15], STEEL);
      b.beam([side * 1.15, top + 4.3, 0], [side * 2.1, 0.5, 5.2], 0.05, WIRE);
      b.beam([side * 1.15, top + 1.2, 0], [side * 2.1, 0.5, 5.2], 0.04, WIRE);
      b.beam([side * hw, top + 1.2, 0], [side * 1.15, top + 1.2, 0], 0.03, WIRE);
    }
    b.box([-1.35, top + 3.95, -0.14], [1.35, top + 4.35, 0.14], STEEL);
    b.surf = SURF.concrete;
    for (const side of [-1, 1]) b.box([side * 2.1 - 0.8, -3, 4.4], [side * 2.1 + 0.8, 0.9, 6.2], rgb('#b3b0aa'), rgb('#b3b0aa'), 0.7);
    b.surf = SURF.boards;
    b.box([-hw, top - 0.1, 0], [hw, top, 2.6], scaleRgb(DECK, 0.8), DECK, 0.4);
    b.surf = SURF.plain;
    b.pop();
  };

  /** The wires out from the tower, and the frame, deck and steps where they come down. */
  const drawZip = (b: MeshBuilder, l: ZipLine, tint: RGB | null): void => {
    const len = Math.hypot(l.ex - l.ax, l.ez - l.az) || 1;
    const dx = (l.ex - l.ax) / len;
    const dz = (l.ez - l.az) / len;
    const nx = dz;
    const nz = -dx;
    b.surf = SURF.steel;
    const steps = 28;
    for (const s of [-1.2, 1.2]) {
      for (let k = 0; k < steps; k++) {
        const p = zipAt(l, k / steps);
        const q = zipAt(l, (k + 1) / steps);
        b.beam([p[0] + nx * s, p[1], p[2] + nz * s], [q[0] + nx * s, q[1], q[2] + nz * s], tint ? 0.14 : 0.05, tint ?? WIRE);
      }
    }
    // the landing, in its own frame: z the way the wire runs, x across it, y from the ground
    b.push(M().makeTranslation(l.ex, l.landing, l.ez).multiply(M().makeRotationY(Math.atan2(dx, dz))));
    const top = l.ey - l.landing;
    if (tint) {
      for (const s of [-1, 1]) b.box([s * 2.4 - 0.2, -0.5, -0.2], [s * 2.4 + 0.2, top + 0.6, 0.2], tint);
      b.box([-2.6, top + 0.3, -0.2], [2.6, top + 0.7, 0.2], tint);
      b.pop();
      return;
    }
    // the portal the wires are made fast to, stayed back to the ground
    for (const s of [-1, 1]) {
      b.box([s * 2.4 - 0.13, -1.2, -0.13], [s * 2.4 + 0.13, top + 0.7, 0.13], STEEL);
      b.beam([s * 2.4, top + 0.5, 0], [s * 3.4, -0.3, 5.5], 0.035, RAIL);
      b.beam([s * 2.4, top * 0.55, 0], [s * 2.4, 0.2, -2.4], 0.05, STEEL);
    }
    b.box([-2.55, top + 0.35, -0.14], [2.55, top + 0.62, 0.14], STEEL);
    // brake blocks on the wires, a little short of the frame
    for (const s of [-1.2, 1.2]) b.box([s - 0.09, top - 0.12, -3.4], [s + 0.09, top + 0.1, -2.6], DARK);
    // the deck people land on, at the height their feet come in
    const deck = Math.max(0.35, top - 2.5);
    b.surf = SURF.boards;
    b.box([-2.9, deck - 0.16, -7.5], [2.9, deck, 1.6], scaleRgb(DECK, 0.85), DECK, 0.3);
    b.surf = SURF.plain;
    for (const [x, z] of [[-2.7, -7.2], [2.7, -7.2], [-2.7, 1.3], [2.7, 1.3]]) b.box([x - 0.09, -1.4, z - 0.09], [x + 0.09, deck - 0.16, z + 0.09], scaleRgb(DECK, 0.7));
    // a rail round the back of it, and steps down off the far end
    b.surf = SURF.steel;
    for (const s of [-1, 1]) {
      b.box([s * 2.85 - 0.03, deck + 1.0, -7.5], [s * 2.85 + 0.03, deck + 1.06, 1.6], STEEL);
      for (let z = -7.4; z <= 1.6; z += 1.5) b.box([s * 2.85 - 0.03, deck, z - 0.03], [s * 2.85 + 0.03, deck + 1.0, z + 0.03], STEEL);
    }
    b.surf = SURF.boards;
    const n = Math.min(60, Math.ceil(deck / 0.22));
    for (let k = 0; k < n; k++) b.box([-0.9, deck - (k + 1) * (deck / n) - 0.05, 1.6 + k * 0.3], [0.9, deck - (k + 1) * (deck / n), 1.92 + k * 0.3], DECK);
    b.surf = SURF.plain;
    b.pop();
  };

  /** The iron way: a wire on pegs up the rock, iron steps where it stands nearly on end, and marker poles from the hut to its foot. */
  const drawFerrata = (b: MeshBuilder, r: FerrataRoute, from: { x: number; z: number }, tint: RGB | null): void => {
    b.surf = SURF.steel;
    const n = r.count;
    for (let i = 0; i < n - 1; i++) {
      const p: V3 = [r.line[i * 3], r.line[i * 3 + 1], r.line[i * 3 + 2]];
      const q: V3 = [r.line[i * 3 + 3], r.line[i * 3 + 4], r.line[i * 3 + 5]];
      if (tint) {
        b.beam([p[0], p[1] + 1.2, p[2]], [q[0], q[1] + 1.2, q[2]], 0.22, tint);
        continue;
      }
      b.beam([p[0], p[1] + 1.0, p[2]], [q[0], q[1] + 1.0, q[2]], 0.028, WIRE);
      // a peg at every point, the wire made fast to it
      b.box([p[0] - 0.04, p[1] - 0.3, p[2] - 0.04], [p[0] + 0.04, p[1] + 1.04, p[2] + 0.04], STEEL);
      // iron steps where the rock stands on end
      const run = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
      if ((q[1] - p[1]) / run > 1.1) {
        const nx = (q[2] - p[2]) / run;
        const nz = -(q[0] - p[0]) / run;
        for (const f of [0.2, 0.5, 0.8]) {
          const x = p[0] + (q[0] - p[0]) * f;
          const y = p[1] + (q[1] - p[1]) * f + 0.16;
          const z = p[2] + (q[2] - p[2]) * f;
          b.beam([x - nx * 0.3, y, z - nz * 0.3], [x + nx * 0.3, y, z + nz * 0.3], 0.028, RAIL);
        }
      }
    }
    if (tint || n < 2) return;
    const top: V3 = [r.line[(n - 1) * 3], r.line[(n - 1) * 3 + 1], r.line[(n - 1) * 3 + 2]];
    b.box([top[0] - 0.04, top[1] - 0.3, top[2] - 0.04], [top[0] + 0.04, top[1] + 1.04, top[2] + 0.04], STEEL);
    // a little flag where the route tops out
    b.surf = SURF.paint;
    b.box([top[0] - 0.03, top[1], top[2] - 0.03], [top[0] + 0.03, top[1] + 2.4, top[2] + 0.03], rgb('#e9e2d0'));
    b.box([top[0] + 0.03, top[1] + 1.8, top[2] - 0.02], [top[0] + 0.8, top[1] + 2.35, top[2] + 0.02], rgb('#c8402f'));
    // red-and-white poles from the hut to the foot of the rock
    const fx = r.line[0];
    const fz = r.line[2];
    const d = Math.hypot(fx - from.x, fz - from.z);
    for (let s = 14; s < d - 4; s += 13) {
      const x = from.x + ((fx - from.x) * s) / d;
      const z = from.z + ((fz - from.z) * s) / d;
      const y = world.heightAt(x, z);
      b.box([x - 0.05, y - 0.3, z - 0.05], [x + 0.05, y + 1.3, z + 0.05], rgb('#e9e2d0'));
      b.box([x - 0.06, y + 0.95, z - 0.06], [x + 0.06, y + 1.3, z + 0.06], rgb('#c8402f'));
    }
    b.surf = SURF.plain;
  };

  const clear = (): void => {
    if (fixed) {
      group.remove(fixed);
      fixed.geometry.dispose();
      fixed = null;
    }
    for (const c of coasters) for (const m of c.sleds) group.remove(m);
    for (const z of zips) for (const r of z.riders) group.remove(r.mesh);
    for (const f of ferratas) for (const m of f.climbers) group.remove(m);
    coasters = [];
    zips = [];
    ferratas = [];
  };

  const mover = (geo: THREE.BufferGeometry): THREE.Mesh => {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = true;
    m.frustumCulled = false;
    m.visible = false;
    m.rotation.order = 'YXZ';
    group.add(m);
    return m;
  };

  return {
    group,
    sync(buildings, ground) {
      const rides = buildings.filter((b) => b.kind === 'coaster' || b.kind === 'zip' || b.kind === 'ferrata' || b.kind === 'bridge');
      const k = `${ground}|` + rides.map((b) => `${b.id}:${b.kind}:${b.x.toFixed(1)},${b.y.toFixed(2)},${b.z.toFixed(1)},${b.rot.toFixed(3)}:${b.open ? 1 : 0}`).join(';');
      if (k === key) return;
      key = k;
      clear();
      if (!rides.length) return;
      const b = new MeshBuilder();
      for (const r of rides) {
        if (r.kind === 'coaster') {
          const track = coasterTrack(world, r);
          drawCoaster(b, track, null);
          // how long a sled takes to each point: hauled up slowly, then as fast as the hill lets it run
          const at = new Float32Array(track.count);
          let v = 2.4;
          for (let i = 1; i < track.count; i++) {
            const ds = Math.hypot(track.line[i * 3] - track.line[i * 3 - 3], track.line[i * 3 + 1] - track.line[i * 3 - 2], track.line[i * 3 + 2] - track.line[i * 3 - 1]);
            const fall = (track.line[i * 3 - 2] - track.line[i * 3 + 1]) / Math.max(0.5, ds);
            const want = i <= track.top ? 2.4 : Math.min(10, Math.max(3.2, 4.5 + fall * 22));
            v += (want - v) * 0.12;
            at[i] = at[i - 1] + ds / Math.max(1.5, i > track.count - 6 ? Math.min(v, 2.5) : v);
          }
          const run = at[track.count - 1];
          const sleds: THREE.Mesh[] = [];
          for (let s = 0; s < 5; s++) sleds.push(mover(sledGeos[(s + r.id) % sledGeos.length]));
          coasters.push({ id: r.id, open: r.open, track, at, lap: run + 14, sleds });
        } else if (r.kind === 'bridge') {
          drawBridge(b, bridgeSpan(world, r), null);
        } else if (r.kind === 'ferrata') {
          const route = ferrataRoute(world, r);
          drawFerrata(b, route, r, null);
          const at = new Float32Array(route.count);
          for (let i = 1; i < route.count; i++) at[i] = at[i - 1] + Math.hypot(route.line[i * 3] - route.line[i * 3 - 3], route.line[i * 3 + 1] - route.line[i * 3 - 2], route.line[i * 3 + 2] - route.line[i * 3 - 1]);
          const climbers: THREE.Mesh[] = [];
          for (let s = 0; s < 3; s++) climbers.push(mover(climberGeos[(s + r.id) % climberGeos.length]));
          ferratas.push({ id: r.id, open: r.open, route, at, climbers });
        } else {
          const line = zipLine(world, r);
          drawZip(b, line, null);
          const len = Math.hypot(line.ex - line.ax, line.ez - line.az) || 1;
          const span = Math.max(9, line.length / 11);
          zips.push({
            id: r.id,
            open: r.open,
            line,
            dx: (line.ex - line.ax) / len,
            dz: (line.ez - line.az) / len,
            span,
            round: span + 34,
            riders: [-1, 1].map((side, i) => ({ mesh: mover(riderGeos[(i + r.id) % riderGeos.length]), side, offset: i * 0.47 + ((r.id * 13) % 10) / 40 })),
          });
        }
      }
      fixed = mesh(b);
      group.add(fixed);
    },
    preview(plan) {
      const on = !!plan && (plan.kind === 'coaster' || plan.kind === 'zip' || plan.kind === 'ferrata' || plan.kind === 'bridge');
      const k = on && plan ? `${plan.kind}:${plan.x.toFixed(1)},${plan.y.toFixed(1)},${plan.z.toFixed(1)},${plan.rot.toFixed(2)}:${plan.issues.length ? 1 : 0}` : '';
      if (k === ghostKey) return;
      ghostKey = k;
      if (ghost) {
        group.remove(ghost);
        ghost.geometry.dispose();
        ghost = null;
      }
      if (!on || !plan) return;
      const b = new MeshBuilder();
      const tint = plan.issues.length ? BAD : GHOST;
      if (plan.kind === 'coaster') drawCoaster(b, coasterTrack(world, plan), tint);
      else if (plan.kind === 'ferrata') drawFerrata(b, ferrataRoute(world, plan), plan, tint);
      else if (plan.kind === 'bridge') drawBridge(b, bridgeSpan(world, plan), tint);
      else drawZip(b, zipLine(world, plan), tint);
      ghost = mesh(b);
      ghost.castShadow = false;
      group.add(ghost);
    },
    update(dt, visited) {
      clock += dt;
      // one lap is owed for each visitor who has gone in since the last look (a few at most: the rest ride double)
      for (const list of [ferratas, coasters, zips] as { id: number }[][]) {
        for (const r of list) {
          const n = visited(r.id);
          const was = counted.get(r.id);
          if (was !== undefined && n > was) owed.set(r.id, Math.min(8, (owed.get(r.id) ?? 0) + n - was));
          counted.set(r.id, n);
        }
      }
      for (const f of ferratas) {
        const r = f.route;
        const total = f.at[r.count - 1];
        for (let s = 0; s < f.climbers.length; s++) {
          const m = f.climbers[s];
          if (!f.open || r.count < 2 || total < 4) {
            m.visible = false;
            continue;
          }
          // a slow way up, one behind the other; from the top they walk off down the back
          const lap = total + 14;
          const way = clock * 0.32 + (s * lap) / f.climbers.length + f.id * 3;
          const d = way % lap;
          if (!sets(m, f.id, Math.floor(way / lap)) || d >= total) {
            m.visible = false;
            continue;
          }
          let lo = 0;
          let hi = r.count - 1;
          while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (f.at[mid] <= d) lo = mid;
            else hi = mid;
          }
          const u = (d - f.at[lo]) / Math.max(1e-4, f.at[hi] - f.at[lo]);
          const dx = r.line[hi * 3] - r.line[lo * 3];
          const dy = r.line[hi * 3 + 1] - r.line[lo * 3 + 1];
          const dz = r.line[hi * 3 + 2] - r.line[lo * 3 + 2];
          const run = Math.hypot(dx, dz) || 1;
          m.visible = true;
          // (stood a little out from the rock, where the steps are)
          m.position.set(r.line[lo * 3] + dx * u - (dx / run) * 0.25, r.line[lo * 3 + 1] + dy * u + 0.12, r.line[lo * 3 + 2] + dz * u - (dz / run) * 0.25);
          m.rotation.set(Math.min(0.55, Math.atan2(dy, run) * 0.4) + Math.sin(clock * 1.3 + s * 2) * 0.04, Math.atan2(dx, dz), 0);
        }
      }
      for (const c of coasters) {
        const t = c.track;
        for (let s = 0; s < c.sleds.length; s++) {
          const m = c.sleds[s];
          if (!c.open) {
            m.visible = false;
            continue;
          }
          const way = clock + (s * c.lap) / c.sleds.length + c.id * 7;
          const tau = way % c.lap;
          const run = c.at[t.count - 1];
          if (!sets(m, c.id, Math.floor(way / c.lap)) || tau >= run) {
            // at the platform, between rides: the sleds drawn standing in the station are these
            m.visible = false;
            continue;
          }
          let lo = 0;
          let hi = t.count - 1;
          while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (c.at[mid] <= tau) lo = mid;
            else hi = mid;
          }
          const f = (tau - c.at[lo]) / Math.max(1e-4, c.at[hi] - c.at[lo]);
          const x = t.line[lo * 3] + (t.line[hi * 3] - t.line[lo * 3]) * f;
          const y = t.line[lo * 3 + 1] + (t.line[hi * 3 + 1] - t.line[lo * 3 + 1]) * f;
          const z = t.line[lo * 3 + 2] + (t.line[hi * 3 + 2] - t.line[lo * 3 + 2]) * f;
          const a = Math.max(0, lo - 1);
          const e = Math.min(t.count - 1, hi + 1);
          const tx = t.line[e * 3] - t.line[a * 3];
          const ty = t.line[e * 3 + 1] - t.line[a * 3 + 1];
          const tz = t.line[e * 3 + 2] - t.line[a * 3 + 2];
          m.visible = true;
          m.position.set(x, y + 0.05, z);
          m.rotation.set(-Math.atan2(ty, Math.hypot(tx, tz) || 1), Math.atan2(tx, tz), 0);
        }
      }
      for (const zr of zips) {
        for (const r of zr.riders) {
          if (!zr.open) {
            r.mesh.visible = false;
            continue;
          }
          const way = clock + r.offset * zr.round + zr.id * 5;
          const tau = way % zr.round;
          if (!sets(r.mesh, zr.id, Math.floor(way / zr.round)) || tau >= zr.span) {
            r.mesh.visible = false;
            continue;
          }
          // away slowly, fast through the middle, into the brake at the end
          const u = tau / zr.span;
          const t = u * u * (3 - 2 * u);
          const p = zipAt(zr.line, t);
          const q = zipAt(zr.line, Math.min(1, t + 0.02));
          r.mesh.visible = true;
          r.mesh.position.set(p[0] + zr.dz * 1.2 * r.side, p[1] - 0.04, p[2] - zr.dx * 1.2 * r.side);
          // swung back a little by the speed
          const lean = Math.sin(u * Math.PI) * 0.22;
          r.mesh.rotation.set(-Math.atan2(q[1] - p[1], Math.hypot(q[0] - p[0], q[2] - p[2]) || 1) * 0.3 + lean, Math.atan2(zr.dx, zr.dz), 0);
        }
      }
    },
  };
}
