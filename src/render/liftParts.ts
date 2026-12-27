import * as THREE from 'three/webgpu';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';

/** Geometry for lift hardware: stations, towers, chairs. All in real metres before scaling. */

export const STEEL = rgb('#9aa4ab');
export const DARK_STEEL = rgb('#4a5158');
export const CABLE = rgb('#23272b');
const CONCRETE = rgb('#b9bcbe');
const GLASS = rgb('#2c4257');
const SNOW = rgb('#f5f8fc');
const RUBBER = rgb('#1d2023');
const WHEEL_YELLOW = rgb('#e0a92e');
const TIMBER = rgb('#7a5236');

const M = () => new THREE.Matrix4();
type V3 = [number, number, number];

/** Height of the bullwheel (and so the cable) above the station floor, before scaling. */
export const STATION_WHEEL_Y = 6.2;
/** The bullwheel sits this far in front of the station origin, toward the line (-z). */
export const STATION_WHEEL_Z = -2.5;

/**
 * Chairlift station. Local frame: the line leaves along -z, the floor is y = 0, and the
 * bullwheel is centred on x = 0 at STATION_WHEEL_Z.
 * @param large valley station with a machine house; otherwise the lighter return station
 */
/**
 * Night light of a cabin's glazing. A cabin is glass all round, so it takes a fraction of what a house window
 * gets: at a window's strength the whole cabin burns out to a white box.
 */
const CABIN_GLOW = 0.1;

export function addStation(b: MeshBuilder, large: boolean, accent: RGB): void {
  const w = large ? 15 : 11;
  const d = large ? 19 : 12;
  const wy = STATION_WHEEL_Y;

  // platform, sunk well into the ground so slopes never show a gap
  b.surf = SURF.concrete;
  b.box([-w / 2 - 1, -3, -6], [w / 2 + 1, 0.3, d], CONCRETE, scaleRgb(CONCRETE, 1.04), 0.85);

  if (large) {
    // machine house behind the loading area: concrete below, boards above, glazed front
    b.box([-w / 2, 0.3, d * 0.42], [w / 2, 2.6, d], CONCRETE);
    b.surf = SURF.boards;
    b.box([-w / 2 - 0.1, 2.6, d * 0.42 - 0.1], [w / 2 + 0.1, 5.2, d + 0.1], TIMBER, scaleRgb(TIMBER, 0.8));
    b.surf = SURF.glass;
    b.quad([-w / 2 + 1, 0.7, d * 0.42 - 0.06], [w / 2 - 1, 0.7, d * 0.42 - 0.06], [w / 2 - 1, 2.4, d * 0.42 - 0.06], [-w / 2 + 1, 2.4, d * 0.42 - 0.06], GLASS, [0, 0, -1], 0, 0.3);
    for (const s of [-1, 1]) {
      b.quad([s * (w / 2 + 0.12), 3.1, d * 0.52], [s * (w / 2 + 0.12), 3.1, d * 0.9], [s * (w / 2 + 0.12), 4.4, d * 0.9], [s * (w / 2 + 0.12), 4.4, d * 0.52], GLASS, [s, 0, 0], 0, 0.25);
    }
    // glazing bars and a frame so the front reads as a window wall, not a panel
    b.surf = SURF.steel;
    const fz = d * 0.42 - 0.1;
    for (let x = -w / 2 + 1; x <= w / 2 - 0.99; x += (w - 2) / 6) b.box([x - 0.06, 0.6, fz - 0.06], [x + 0.06, 2.5, fz + 0.04], DARK_STEEL);
    for (const y of [0.64, 2.46]) b.box([-w / 2 + 0.9, y - 0.07, fz - 0.07], [w / 2 - 0.9, y + 0.07, fz + 0.04], DARK_STEEL);
    for (const s of [-1, 1]) {
      const x = s * (w / 2 + 0.16);
      for (let k = 0; k <= 3; k++) {
        const z = d * (0.52 + (0.38 * k) / 3);
        b.box([x - 0.05, 3.05, z - 0.05], [x + 0.05, 4.45, z + 0.05], DARK_STEEL);
      }
    }
    b.surf = SURF.paint;
    b.box([-w / 2 - 0.5, 5.2, d * 0.42 - 0.5], [w / 2 + 0.5, 5.5, d + 0.5], scaleRgb(accent, 0.8), scaleRgb(accent, 0.9));
    b.forceSnow = 2;
    b.surf = SURF.plain;
    b.box([-w / 2 - 0.35, 5.5, d * 0.42 - 0.35], [w / 2 + 0.35, 5.95, d + 0.35], scaleRgb(SNOW, 0.88), SNOW);
    b.forceSnow = null;
  }

  // operator's cabin beside the loading point: glass on three sides
  const cx = w / 2 - 1.5;
  b.surf = SURF.paint;
  b.box([cx - 1.3, 0.3, 1.2], [cx + 1.3, 1.25, 3.8], DARK_STEEL);
  b.box([cx - 1.45, 2.75, 1.05], [cx + 1.45, 2.95, 3.95], accent, accent, 0.9);
  b.surf = SURF.glass;
  b.box([cx - 1.25, 1.25, 1.25], [cx + 1.25, 2.75, 3.75], GLASS, GLASS, 0, 0.2);
  b.surf = SURF.steel;
  for (const [px, pz] of [[cx - 1.3, 1.2], [cx + 1.3, 1.2], [cx - 1.3, 3.8], [cx + 1.3, 3.8]]) {
    b.box([px - 0.06, 1.25, pz - 0.06], [px + 0.06, 2.75, pz + 0.06], DARK_STEEL);
  }

  // gantry: two portal frames carrying the drive, tied by rails along the line
  const gx = w / 2 + 0.2;
  const top = wy + 1.35;
  for (const z of [-4.4, d * 0.3]) {
    for (const s of [-1, 1]) b.beam([s * gx, -3, z], [s * gx, top, z], 0.24, STEEL);
    b.beam([-gx, top, z], [gx, top, z], 0.26, STEEL);
    for (const s of [-1, 1]) b.beam([s * gx, top - 1.5, z], [s * (gx - 1.5), top, z], 0.1, DARK_STEEL);
  }
  for (const s of [-1, 1]) b.beam([s * gx, top, -4.4], [s * gx, top, d * 0.3], 0.2, STEEL);

  // canopy: a folded shell in the lift's colour with a down-turned lip toward the line
  b.surf = SURF.paint;
  const lip = -6.6;
  const back = d * 0.42;
  const cw = w / 2 + 1.5;
  const roof = (z0: number, y0: number, z1: number, y1: number, snow: boolean) => {
    const len = Math.hypot(z1 - z0, y1 - y0);
    const ang = Math.atan2(y1 - y0, z1 - z0);
    b.push(M().makeTranslation(0, y0, z0).multiply(M().makeRotationX(-ang)));
    b.surf = SURF.paint;
    b.box([-cw, 0, 0], [cw, 0.32, len], accent, scaleRgb(accent, 0.92));
    if (snow) {
      b.forceSnow = 2;
      b.surf = SURF.plain;
      b.box([-cw + 0.15, 0.32, 0.1], [cw - 0.15, 0.72, len - 0.1], scaleRgb(SNOW, 0.88), SNOW);
      b.forceSnow = null;
    }
    b.pop();
  };
  roof(lip, top - 0.9, lip + 2.4, top + 0.5, false);
  roof(lip + 2.4, top + 0.5, back * 0.45, top + 0.95, true);
  roof(back * 0.45, top + 0.95, back, top + 0.35, true);
  // glazed side strips under the canopy
  b.surf = SURF.glass;
  for (const s of [-1, 1]) {
    b.quad([s * cw, top - 0.75, lip + 2.6], [s * cw, top - 0.75, back - 0.4], [s * cw, top + 0.3, back - 0.4], [s * cw, top + 0.3, lip + 2.6], GLASS, [s, 0, 0], 0, 0.25);
  }

  // drive: bullwheel on a shaft hung from the gantry
  b.surf = SURF.paint;
  b.wheel([0, wy, STATION_WHEEL_Z], [0, 1, 0], 2.7, 0.2, 18, WHEEL_YELLOW, scaleRgb(WHEEL_YELLOW, 0.7));
  b.wheel([0, wy + 0.02, STATION_WHEEL_Z], [0, 1, 0], 2.82, 0.09, 18, RUBBER);
  b.surf = SURF.steel;
  b.cylinder(0, STATION_WHEEL_Z, wy - 0.5, top + 0.2, 0.34, 0.34, 8, DARK_STEEL);
  b.box([-1.1, top - 0.5, STATION_WHEEL_Z - 1.4], [1.1, top + 0.3, STATION_WHEEL_Z + 1.4], DARK_STEEL);
  b.beam([-gx, top - 0.1, STATION_WHEEL_Z], [gx, top - 0.1, STATION_WHEEL_Z], 0.2, STEEL);

  // queue rails and a name board
  b.surf = SURF.steel;
  for (const s of [-1, 1]) {
    const x = s * 3.4;
    for (const z of [1.5, 4.5, 7.5]) b.box([x - 0.05, 0.3, z - 0.05], [x + 0.05, 1.35, z + 0.05], STEEL);
    b.beam([x, 1.3, 1.5], [x, 1.3, 7.5], 0.05, STEEL);
    b.beam([x, 0.85, 1.5], [x, 0.85, 7.5], 0.04, STEEL);
  }
  b.surf = SURF.paint;
  b.box([-2.6, top - 0.75, lip - 0.12], [2.6, top + 0.1, lip], rgb('#f3f0e8'));
  b.surf = SURF.plain;
}

export interface TowerSpec {
  x: number;
  /** ground height at the tower */
  y: number;
  z: number;
  /** cable height above the ground */
  height: number;
}

/**
 * Lift tower in world coordinates: footing, tapered tube, crossarm, a sheave train under each
 * cable, a work platform and a ladder.
 * @param ux,uz unit vector along the line
 * @param offset half the gap between the two cables
 */
export function addTower(b: MeshBuilder, t: TowerSpec, ux: number, uz: number, offset: number, accent: RGB, index: number, tri = false): void {
  // tall towers get a stouter tube and footing
  const girth = (1 + Math.max(0, t.height - 14) / 34) * (tri ? 1.35 : 1);
  const px = -uz;
  const pz = ux;
  const top = t.y + t.height;
  const P = (along: number, side: number, y: number): V3 => [t.x + ux * along + px * side, y, t.z + uz * along + pz * side];

  b.surf = SURF.concrete;
  b.push(M().makeTranslation(t.x, 0, t.z).multiply(M().makeRotationY(Math.atan2(ux, uz))));
  b.box([-0.95 * girth, t.y - 3.5, -0.95 * girth], [0.95 * girth, t.y + 0.45, 0.95 * girth], CONCRETE, CONCRETE, 0.9);
  b.surf = SURF.steel;
  b.cylinder(0, 0, t.y + 0.4, top + 0.5, 0.6 * girth, 0.34 * Math.sqrt(girth) * (tri ? 1.7 : 1), 8, STEEL);
  // flange at the foot and a collar under the crossarm
  b.cylinder(0, 0, t.y + 0.4, t.y + 0.62, 0.86 * girth, 0.86 * girth, 8, DARK_STEEL, true);
  b.cylinder(0, 0, top - 0.5, top - 0.3, 0.52 * Math.sqrt(girth), 0.52 * Math.sqrt(girth), 8, DARK_STEEL, true);
  b.pop();

  if (tri) {
    // a 3S tower: a deep crossarm, braced to the shaft, and under each side a long saddle the two
    // track ropes lie in, with a line of rollers between them for the rope that pulls
    b.beam(P(0, -(offset + 1.6), top + 1.0), P(0, offset + 1.6, top + 1.0), 0.42, DARK_STEEL, 0.8);
    for (const s of [-1, 1]) {
      b.beam(P(0, s * 0.4, top - 4.5), P(0, s * (offset - 0.6), top + 0.7), 0.2, STEEL);
      for (const o of [-TRACK_GAP, TRACK_GAP]) {
        b.beam(P(-7, s * offset + o, top - 0.5), P(-3.5, s * offset + o, top - 0.1), 0.17, DARK_STEEL);
        b.beam(P(-3.5, s * offset + o, top - 0.1), P(3.5, s * offset + o, top - 0.1), 0.17, DARK_STEEL);
        b.beam(P(3.5, s * offset + o, top - 0.1), P(7, s * offset + o, top - 0.5), 0.17, DARK_STEEL);
      }
      for (const a of [-3.2, 0, 3.2]) b.beam(P(a, s * offset, top - 0.1), P(a, s * offset, top + 0.9), 0.16, DARK_STEEL);
      for (let k = 0; k < 6; k++) {
        b.surf = SURF.paint;
        b.wheel(P(-4.5 + k * 1.8, s * offset, top - HAUL_DROP + 0.32), [px, 0, pz], 0.3, 0.1, 10, accent, scaleRgb(accent, 0.6));
        b.surf = SURF.steel;
      }
      // a walkway along the saddle
      b.beam(P(-6, s * (offset + 1.25), top - 0.7), P(6, s * (offset + 1.25), top - 0.7), 0.05, STEEL);
      b.beam(P(-6, s * (offset + 1.25), top + 0.3), P(6, s * (offset + 1.25), top + 0.3), 0.04, STEEL);
    }
  } else {
    // crossarm with a slight upward kink at each end
    b.beam(P(0, -(offset + 1.1), top + 0.55), P(0, offset + 1.1, top + 0.55), 0.25, DARK_STEEL, 0.8);
  }
  for (const s of tri ? [] : [-1, 1]) {
    // sheave train: a rocker beam with rubber-lined wheels the cable runs over
    b.surf = SURF.steel;
    b.beam(P(-2.5, s * offset, top - 0.62), P(2.5, s * offset, top - 0.62), 0.12, DARK_STEEL);
    b.beam(P(0, s * offset, top - 0.6), P(0, s * offset, top + 0.5), 0.14, DARK_STEEL);
    for (let k = 0; k < 4; k++) {
      const a = -2.1 + k * 1.4;
      b.surf = SURF.paint;
      b.wheel(P(a, s * offset, top - 0.36), [px, 0, pz], 0.36, 0.07, 10, accent, scaleRgb(accent, 0.6));
      b.surf = SURF.steel;
    }
    // cable catcher
    b.beam(P(-2.6, s * (offset + 0.32), top - 0.2), P(2.6, s * (offset + 0.32), top - 0.2), 0.04, STEEL);
  }

  // work platform and ladder on the downhill side
  b.surf = SURF.steel;
  b.box(
    [Math.min(P(-0.9, -0.9, 0)[0], P(0.9, 0.9, 0)[0]), top - 1.55, Math.min(P(-0.9, -0.9, 0)[2], P(0.9, 0.9, 0)[2])],
    [Math.max(P(-0.9, -0.9, 0)[0], P(0.9, 0.9, 0)[0]), top - 1.45, Math.max(P(-0.9, -0.9, 0)[2], P(0.9, 0.9, 0)[2])],
    DARK_STEEL,
  );
  for (const s of [-1, 1]) b.beam(P(-0.72, s * 0.24, t.y + 1.2), P(-0.5, s * 0.24, top - 1.5), 0.035, STEEL);
  const rungs = Math.max(3, Math.floor((t.height - 2.7) / 0.9));
  for (let r = 0; r <= rungs; r++) {
    const f = r / rungs;
    const y = t.y + 1.2 + (top - 1.5 - t.y - 1.2) * f;
    const a = -0.72 + 0.22 * f;
    b.beam(P(a, -0.24, y), P(a, 0.24, y), 0.025, STEEL);
  }
  // number plate in the lift's colour
  b.surf = SURF.paint;
  b.push(M().makeTranslation(t.x, t.y + 2.6, t.z).multiply(M().makeRotationY(Math.atan2(ux, uz))));
  b.box([-0.42, 0, 0.6], [0.42, 0.6, 0.66], accent);
  b.pop();
  b.surf = SURF.plain;
  void index;
}

/** On a 3S the two ropes the cabins roll on lie this far to each side of the line, and the rope that pulls hangs this far below them. */
export const TRACK_GAP = 0.82;
export const HAUL_DROP = 0.55;

/** Seat pitch on a chair, and the seat surface height below the grip. */
export const CHAIR_SEAT_PITCH = 0.78;
export const CHAIR_SEAT_Y = -2.98;
const BUBBLE = rgb('#d98a2c');
const CUSHION = rgb('#2b2f36');

export interface ChairOptions {
  seats: number;
  /** weather cover: none, folded up over the hanger, or pulled down over the riders */
  bubble?: 'none' | 'up' | 'down';
  /** padded, heated seats instead of bare slats */
  heated?: boolean;
  /** the chair as it is drawn from across the valley: the same shape in a few boxes */
  far?: boolean;
}

/**
 * A chair hanging from its grip at the origin; riders face +z. The seat surface is at
 * y = CHAIR_SEAT_Y and seats are CHAIR_SEAT_PITCH apart, centred on x = 0.
 */
export function buildChair(accent: RGB, opts: ChairOptions = { seats: 3 }): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const seat = CHAIR_SEAT_Y;
  const hw = (opts.seats * CHAIR_SEAT_PITCH) / 2 + 0.11;
  const heavy = opts.seats >= 4;
  if (opts.far) {
    // A few pixels high, and the same pixels as the full one: every piece that shows from across the valley is here
    // in its own colour and size (the back in its slats, the hoops, the bars), with the joints and rails left out.
    b.surf = SURF.steel;
    b.box([-0.2, 0.02, heavy ? -0.6 : -0.42], [0.2, 0.34, heavy ? 0.6 : 0.42], DARK_STEEL);
    b.beam([0, 0.1, 0], [0, seat + 1.05, -0.5], heavy ? 0.085 : 0.065, STEEL);
    b.beam([-hw, seat + 1.05, -0.5], [hw, seat + 1.05, -0.5], 0.05, STEEL);
    for (const s of [-1, 1]) b.beam([s * hw, seat + 1.05, -0.5], [s * hw, seat - 0.02, -0.42], 0.045, STEEL);
    b.surf = SURF.paint;
    const fw = hw - 0.06;
    if (opts.heated) {
      b.box([-fw, seat - 0.12, -0.4], [fw, seat + 0.02, 0.4], CUSHION, scaleRgb(CUSHION, 1.25), 0.4);
      b.box([-fw, seat + 0.08, -0.52], [fw, seat + 0.98, -0.4], CUSHION, scaleRgb(CUSHION, 1.2));
      b.box([-fw, seat + 0.62, -0.53], [fw, seat + 0.74, -0.39], accent);
    } else {
      b.box([-fw, seat - 0.06, -0.38], [fw, seat, 0.4], scaleRgb(accent, 0.85), accent, 0.5);
      for (const y of [0.22, 0.55, 0.86]) b.box([-fw, seat + y - 0.12, -0.5], [fw, seat + y + 0.12, -0.43], accent);
    }
    b.surf = SURF.steel;
    b.beam([-hw + 0.08, seat + 1.3, 0.55], [hw - 0.08, seat + 1.3, 0.55], 0.04, DARK_STEEL);
    b.beam([-hw + 0.28, seat + 0.75, 1.05], [hw - 0.28, seat + 0.75, 1.05], 0.035, DARK_STEEL);
    if (opts.bubble && opts.bubble !== 'none') {
      const down = opts.bubble === 'down';
      const cy = seat + 0.72;
      const cz = -0.08;
      const R = 1.22;
      const a0 = down ? -0.42 : 1.2;
      const a1 = down ? 1.95 : 3.45;
      const pieces = 3;
      const at = (a: number): [number, number] => [cy + Math.sin(a) * R, cz + Math.cos(a) * R];
      b.surf = SURF.glass;
      for (let k = 0; k < pieces; k++) {
        const p0 = at(a0 + ((a1 - a0) * k) / pieces);
        const p1 = at(a0 + ((a1 - a0) * (k + 1)) / pieces);
        const mid = a0 + ((a1 - a0) * (k + 0.5)) / pieces;
        b.quad([-hw - 0.06, p0[0], p0[1]], [hw + 0.06, p0[0], p0[1]], [hw + 0.06, p1[0], p1[1]], [-hw - 0.06, p1[0], p1[1]], BUBBLE, [0, Math.sin(mid), Math.cos(mid)], 0, 0);
        for (const s of [-1, 1]) b.tri([s * (hw + 0.06), cy, cz], [s * (hw + 0.06), p0[0], p0[1]], [s * (hw + 0.06), p1[0], p1[1]], BUBBLE, BUBBLE, BUBBLE, [s, 0, 0], 0, 0, 0, 0);
      }
    }
    b.surf = SURF.plain;
    return b.build();
  }
  // grip and hanger: down from the cable, then cranked back so it clears the riders' heads
  b.surf = SURF.steel;
  b.box([-0.2, 0.02, heavy ? -0.6 : -0.42], [0.2, 0.34, heavy ? 0.6 : 0.42], DARK_STEEL);
  const tube = heavy ? 0.085 : 0.065;
  b.beam([0, 0.1, 0], [0, -0.9, -0.05], tube, STEEL);
  b.beam([0, -0.9, -0.05], [0, -1.75, -0.5], tube, STEEL);
  b.beam([0, -1.75, -0.5], [0, seat + 1.05, -0.5], tube, STEEL);
  // frame: top bar, side hoops, seat rails
  b.beam([-hw, seat + 1.05, -0.5], [hw, seat + 1.05, -0.5], 0.05, STEEL);
  for (const s of [-1, 1]) {
    b.beam([s * hw, seat + 1.05, -0.5], [s * hw, seat - 0.02, -0.42], 0.045, STEEL);
    b.beam([s * hw, seat - 0.02, -0.42], [s * hw, seat - 0.02, 0.36], 0.045, STEEL);
    b.beam([s * hw, seat + 0.28, -0.3], [s * hw, seat + 0.28, 0.3], 0.04, STEEL);
  }
  b.surf = SURF.paint;
  const w = hw - 0.06;
  if (opts.heated) {
    // one padded cushion and backrest, with a stripe of the lift's colour
    b.box([-w, seat - 0.12, -0.4], [w, seat + 0.02, 0.4], CUSHION, scaleRgb(CUSHION, 1.25), 0.4);
    b.box([-w, seat + 0.08, -0.52], [w, seat + 0.98, -0.4], CUSHION, scaleRgb(CUSHION, 1.2));
    b.box([-w, seat + 0.62, -0.53], [w, seat + 0.74, -0.39], accent);
  } else {
    // seat and backrest slats in the lift's colour
    for (const z of [-0.26, 0.02, 0.28]) b.box([-w, seat - 0.06, z - 0.12], [w, seat, z + 0.12], scaleRgb(accent, 0.85), accent, 0.5);
    for (const y of [0.22, 0.55, 0.86]) b.box([-w, seat + y - 0.12, -0.5], [w, seat + y + 0.12, -0.43], accent);
  }
  // safety bar, raised, and the footrest hanging from it
  b.surf = SURF.steel;
  const bar = hw - 0.08;
  for (const s of [-1, 1]) {
    b.beam([s * bar, seat + 1.0, -0.45], [s * bar, seat + 1.3, 0.55], 0.035, DARK_STEEL);
    b.beam([s * bar * 0.5, seat + 1.3, 0.55], [s * bar * 0.5, seat + 0.75, 1.05], 0.03, DARK_STEEL);
  }
  b.beam([-bar, seat + 1.3, 0.55], [bar, seat + 1.3, 0.55], 0.04, DARK_STEEL);
  b.beam([-bar + 0.2, seat + 0.75, 1.05], [bar - 0.2, seat + 0.75, 1.05], 0.035, DARK_STEEL);

  if (opts.bubble && opts.bubble !== 'none') {
    // a tinted shell hinged at the hanger: up it sits over the back, down it closes over the riders
    const down = opts.bubble === 'down';
    const cy = seat + 0.72;
    const cz = -0.08;
    const R = 1.22;
    const a0 = down ? -0.42 : 1.2;
    const a1 = down ? 1.95 : 3.45;
    const pieces = 6;
    const at = (a: number): [number, number] => [cy + Math.sin(a) * R, cz + Math.cos(a) * R];
    for (let k = 0; k < pieces; k++) {
      const p0 = at(a0 + ((a1 - a0) * k) / pieces);
      const p1 = at(a0 + ((a1 - a0) * (k + 1)) / pieces);
      const mid = a0 + ((a1 - a0) * (k + 0.5)) / pieces;
      b.surf = SURF.glass;
      b.quad([-hw - 0.06, p0[0], p0[1]], [hw + 0.06, p0[0], p0[1]], [hw + 0.06, p1[0], p1[1]], [-hw - 0.06, p1[0], p1[1]], BUBBLE, [0, Math.sin(mid), Math.cos(mid)], 0, 0);
      b.surf = SURF.steel;
      for (const s of [-1, 1]) b.beam([s * (hw + 0.06), p0[0], p0[1]], [s * (hw + 0.06), p1[0], p1[1]], 0.035, DARK_STEEL);
    }
    // end caps: the shell is closed at the sides
    b.surf = SURF.glass;
    for (const s of [-1, 1]) {
      for (let k = 0; k < pieces; k++) {
        const p0 = at(a0 + ((a1 - a0) * k) / pieces);
        const p1 = at(a0 + ((a1 - a0) * (k + 1)) / pieces);
        b.tri([s * (hw + 0.06), cy, cz], [s * (hw + 0.06), p0[0], p0[1]], [s * (hw + 0.06), p1[0], p1[1]], BUBBLE, BUBBLE, BUBBLE, [s, 0, 0], 0, 0, 0, 0);
      }
    }
  }
  b.surf = SURF.plain;
  return b.build();
}

/** Length of a T-bar from its grip to the bar, fully drawn out. Scale the model in y to reel it in. */
export const TBAR_LENGTH = 4.2;
/**
 * T-bar hanging from its grip at the origin: a spring box, the pole, and the bar two riders
 * lean against. Riders face +z; the pole trails back to them.
 */
export function buildTBar(accent: RGB): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const L = TBAR_LENGTH;
  b.surf = SURF.steel;
  b.box([-0.14, -0.02, -0.3], [0.14, 0.26, 0.3], DARK_STEEL);
  b.surf = SURF.paint;
  b.box([-0.13, -0.62, -0.16], [0.13, -0.02, 0.16], accent, scaleRgb(accent, 0.8));
  b.surf = SURF.steel;
  b.beam([0, -0.6, 0], [0, -L, -1.15], 0.035, STEEL);
  b.surf = SURF.paint;
  b.beam([-0.62, -L, -1.15], [0.62, -L, -1.15], 0.05, accent);
  b.surf = SURF.plain;
  return b.build();
}

/** Height of a drag lift's bullwheel above its station floor, before scaling. */
export const DRAG_WHEEL_Y = 3.7;
/**
 * Drag lift station: a bullwheel on a braced post and a small hut for the attendant. Same
 * local frame as the others: the line leaves along -z, the wheel sits at STATION_WHEEL_Z.
 */
export function addDragStation(b: MeshBuilder, base: boolean, accent: RGB): void {
  const wy = DRAG_WHEEL_Y;
  const z = STATION_WHEEL_Z;
  b.surf = SURF.concrete;
  b.box([-1.5, -3, z - 1.5], [1.5, 0.35, z + 1.5], CONCRETE, scaleRgb(CONCRETE, 1.04), 0.9);
  b.surf = SURF.steel;
  // post, back stay and the arm the wheel hangs from
  b.cylinder(0, z + 0.9, 0.3, wy + 0.9, 0.3, 0.22, 8, STEEL);
  b.beam([0, wy + 0.8, z + 0.9], [0, wy + 0.8, z - 0.3], 0.16, STEEL);
  b.beam([0, 0.3, z + 4.2], [0, wy + 0.5, z + 1.0], 0.1, DARK_STEEL);
  b.cylinder(0, z, wy - 0.3, wy + 0.8, 0.16, 0.16, 8, DARK_STEEL);
  b.surf = SURF.paint;
  b.wheel([0, wy, z], [0, 1, 0], 2.0, 0.16, 16, WHEEL_YELLOW, scaleRgb(WHEEL_YELLOW, 0.7));
  b.wheel([0, wy + 0.02, z], [0, 1, 0], 2.1, 0.07, 16, RUBBER);
  // the attendant's hut beside the track
  const hx = base ? 4.6 : 4.2;
  const hs = base ? 1.7 : 1.2;
  b.surf = SURF.concrete;
  b.box([hx - hs - 0.15, -2, 0.6 - 0.15], [hx + hs + 0.15, 0.3, 0.6 + hs * 2 + 0.15], CONCRETE);
  b.surf = SURF.boards;
  b.box([hx - hs, 0.3, 0.6], [hx + hs, 2.7, 0.6 + hs * 2], TIMBER, scaleRgb(TIMBER, 0.8));
  b.surf = SURF.glass;
  b.quad([hx - hs - 0.03, 1.3, 0.9], [hx - hs - 0.03, 1.3, 0.3 + hs * 2], [hx - hs - 0.03, 2.3, 0.3 + hs * 2], [hx - hs - 0.03, 2.3, 0.9], GLASS, [-1, 0, 0], 0, 0.6);
  b.quad([hx - hs + 0.3, 1.3, 0.57], [hx + hs - 0.3, 1.3, 0.57], [hx + hs - 0.3, 2.3, 0.57], [hx - hs + 0.3, 2.3, 0.57], GLASS, [0, 0, -1], 0, 0.6);
  b.surf = SURF.paint;
  b.box([hx - hs - 0.4, 2.7, 0.2], [hx + hs + 0.4, 2.95, 1.0 + hs * 2], scaleRgb(accent, 0.85), accent);
  b.forceSnow = 2;
  b.surf = SURF.plain;
  b.box([hx - hs - 0.3, 2.95, 0.3], [hx + hs + 0.3, 3.3, 0.9 + hs * 2], scaleRgb(SNOW, 0.88), SNOW);
  b.forceSnow = null;
  if (base) {
    // a short lane of rails to line people up
    b.surf = SURF.steel;
    for (const s of [-1, 1]) {
      const x = s * 1.9;
      for (const zz of [1.5, 4, 6.5]) b.box([x - 0.05, 0.1, zz - 0.05], [x + 0.05, 1.2, zz + 0.05], STEEL);
      b.beam([x, 1.15, 1.5], [x, 1.15, 6.5], 0.045, STEEL);
    }
  }
  b.surf = SURF.plain;
}

/**
 * Angle station, where a line changes direction: a deck, a gantry under a low roof, and a
 * turning wheel for each cable. It is the same from every side, so one model serves any bend.
 * The floor is y = 0 and the cables pass at `wheelY`, centred on the origin.
 */
export function addAngleStation(b: MeshBuilder, accent: RGB, wheelY: number, half: number): void {
  b.surf = SURF.concrete;
  b.cylinder(0, 0, -3, 0.3, half + 1.2, half + 1.2, 16, CONCRETE, true, 0.85);
  const top = wheelY + 1.5;
  b.surf = SURF.steel;
  const post = half * 0.86;
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    b.beam([sx * post, -2, sz * post], [sx * post, top, sz * post], 0.24, STEEL);
    b.beam([sx * post, top - 1.6, sz * post], [sx * (post - 1.6), top, sz * (post - 1.6)], 0.1, DARK_STEEL);
  }
  for (const s of [-1, 1]) {
    b.beam([s * post, top, -post], [s * post, top, post], 0.22, STEEL);
    b.beam([-post, top, s * post], [post, top, s * post], 0.22, STEEL);
  }
  b.beam([-post, top, 0], [post, top, 0], 0.2, STEEL);
  b.beam([0, top, -post], [0, top, post], 0.2, STEEL);
  // the turning wheels, hung from the gantry
  for (const s of [-1, 1]) {
    b.surf = SURF.paint;
    b.wheel([s * half * 0.36, wheelY, 0], [0, 1, 0], half * 0.3, 0.2, 16, WHEEL_YELLOW, scaleRgb(WHEEL_YELLOW, 0.7));
    b.surf = SURF.steel;
    b.cylinder(s * half * 0.36, 0, wheelY - 0.3, top, 0.22, 0.22, 8, DARK_STEEL);
  }
  // roof: a low pyramid in the lift's colour over a timber fascia, snow lying on it
  const eave = half + 1.0;
  const ry = top + 0.25;
  b.surf = SURF.boards;
  b.box([-eave + 0.25, ry, -eave + 0.25], [eave - 0.25, ry + 0.5, eave - 0.25], TIMBER, scaleRgb(TIMBER, 0.8));
  const apex: V3 = [0, ry + 0.5 + half * 0.42, 0];
  const corners: V3[] = [[-eave, ry + 0.5, -eave], [eave, ry + 0.5, -eave], [eave, ry + 0.5, eave], [-eave, ry + 0.5, eave]];
  for (let k = 0; k < 4; k++) {
    const p0 = corners[k];
    const p1 = corners[(k + 1) % 4];
    const out: V3 = [(p0[0] + p1[0]) / 2, half * 2, (p0[2] + p1[2]) / 2];
    // the lower third shows the paint, the rest carries snow
    const m0: V3 = [p0[0] * 0.72, ry + 0.5 + half * 0.42 * 0.28, p0[2] * 0.72];
    const m1: V3 = [p1[0] * 0.72, ry + 0.5 + half * 0.42 * 0.28, p1[2] * 0.72];
    b.surf = SURF.paint;
    b.quad(p0, p1, m1, m0, accent, out);
    b.forceSnow = 2;
    b.surf = SURF.plain;
    b.tri(m0, m1, apex, SNOW, SNOW, scaleRgb(SNOW, 0.92), out);
    b.forceSnow = null;
  }
  // a hut for the attendant on one corner
  b.surf = SURF.boards;
  b.box([post - 2.6, 0.3, post - 2.6], [post - 0.3, 2.7, post - 0.3], TIMBER, scaleRgb(TIMBER, 0.8));
  b.surf = SURF.glass;
  b.quad([post - 2.63, 1.3, post - 2.3], [post - 2.63, 1.3, post - 0.6], [post - 2.63, 2.3, post - 0.6], [post - 2.63, 2.3, post - 2.3], GLASS, [-1, 0, 0], 0, 0.6);
  b.surf = SURF.plain;
}

/** Height of the gondola station's bullwheel above its floor, before scaling. */
export const GONDOLA_WHEEL_Y = 7.4;

/**
 * Gondola station: a glazed hall the cabins run into. Same local frame as the chairlift
 * station: the line leaves along -z, the floor is y = 0, the bullwheel is at STATION_WHEEL_Z.
 * @param valley the valley station has a ticket hall on its side; the mountain one a terrace
 */
export function addGondolaStation(b: MeshBuilder, valley: boolean, accent: RGB): void {
  const w = 17;
  const z0 = -7;
  const z1 = 27;
  const eave = 8.6;
  const ridge = 11.4;
  const wy = GONDOLA_WHEEL_Y;
  const hw = w / 2;

  // plinth, sunk well into the ground
  b.surf = SURF.concrete;
  b.box([-hw - 1.2, -3, z0 - 1], [hw + 1.2, 0.3, z1 + 1], CONCRETE, scaleRgb(CONCRETE, 1.04), 0.85);

  // side walls: concrete below, a band of glass, timber above
  for (const s of [-1, 1]) {
    const x = s * hw;
    b.surf = SURF.concrete;
    b.box([Math.min(x, x - s * 0.4), 0.3, z0 + 2], [Math.max(x, x - s * 0.4), 3.2, z1], CONCRETE);
    b.surf = SURF.boards;
    b.box([Math.min(x, x - s * 0.4), 6.2, z0 + 2], [Math.max(x, x - s * 0.4), eave, z1], TIMBER, scaleRgb(TIMBER, 0.8));
    b.surf = SURF.glass;
    b.quad([x + s * 0.02, 3.2, z0 + 2], [x + s * 0.02, 3.2, z1], [x + s * 0.02, 6.2, z1], [x + s * 0.02, 6.2, z0 + 2], GLASS, [s, 0, 0], 0, 0.09);
    b.surf = SURF.steel;
    for (let z = z0 + 2; z <= z1 + 0.01; z += (z1 - z0 - 2) / 8) b.box([x - 0.08 + s * 0.06, 3.2, z - 0.08], [x + 0.08 + s * 0.06, 6.2, z + 0.08], DARK_STEEL);
    b.box([x - 0.1 + s * 0.06, 4.62, z0 + 2], [x + 0.1 + s * 0.06, 4.78, z1], DARK_STEEL);
    // portal frame at the mouth
    b.beam([x, -3, z0], [x, eave, z0], 0.3, STEEL);
  }
  // back wall
  b.surf = SURF.concrete;
  b.box([-hw, 0.3, z1 - 0.4], [hw, 3.2, z1], CONCRETE);
  b.surf = SURF.boards;
  b.box([-hw, 3.2, z1 - 0.4], [hw, eave, z1], TIMBER, scaleRgb(TIMBER, 0.8));
  for (const s of [-1, 1]) b.tri([-hw, eave, z1], [hw, eave, z1], [0, ridge, z1], TIMBER, TIMBER, TIMBER, [0, 0, s]);
  // front: open below for the cabins, glazed gable above
  b.surf = SURF.steel;
  b.beam([-hw, eave, z0], [hw, eave, z0], 0.3, STEEL);
  b.surf = SURF.glass;
  b.tri([-hw, eave, z0 + 0.05], [hw, eave, z0 + 0.05], [0, ridge, z0 + 0.05], GLASS, GLASS, GLASS, [0, 0, -1], 0, 0, 0, 0.06);
  b.surf = SURF.steel;
  b.beam([0, eave, z0], [0, ridge, z0], 0.1, DARK_STEEL);
  for (const s of [-1, 1]) b.beam([s * hw * 0.5, eave, z0], [s * hw * 0.5, (eave + ridge) / 2, z0], 0.08, DARK_STEEL);

  // roof: two pitches in the lift's colour, oversailing the mouth, with snow
  const pitch = Math.atan2(ridge - eave, hw);
  const len = (hw + 1.3) / Math.cos(pitch);
  for (const s of [0, 1]) {
    const m = M().makeTranslation(0, ridge + 0.1, 0);
    if (s) m.multiply(M().makeRotationY(Math.PI));
    m.multiply(M().makeRotationZ(-pitch));
    b.push(m);
    b.surf = SURF.paint;
    const a0 = s ? -(z1 + 0.8) : z0 - 2.6;
    const a1 = s ? -(z0 - 2.6) : z1 + 0.8;
    b.box([-0.05, -0.36, a0], [len, 0, a1], scaleRgb(accent, 0.85), accent);
    b.forceSnow = 2;
    b.surf = SURF.plain;
    b.box([-0.05, 0, a0 + 0.15], [len - 0.12, 0.46, a1 - 0.15], scaleRgb(SNOW, 0.88), SNOW);
    b.forceSnow = null;
    b.pop();
  }
  b.surf = SURF.paint;
  b.box([-0.2, ridge + 0.02, z0 - 2.6], [0.2, ridge + 0.22, z1 + 0.8], scaleRgb(accent, 0.7));

  // drive: bullwheel on a shaft under a machinery deck
  b.surf = SURF.paint;
  b.wheel([0, wy, STATION_WHEEL_Z], [0, 1, 0], 3.5, 0.24, 20, WHEEL_YELLOW, scaleRgb(WHEEL_YELLOW, 0.7));
  b.wheel([0, wy + 0.02, STATION_WHEEL_Z], [0, 1, 0], 3.64, 0.1, 20, RUBBER);
  b.surf = SURF.steel;
  b.cylinder(0, STATION_WHEEL_Z, wy - 0.5, eave, 0.4, 0.4, 8, DARK_STEEL);
  b.box([-hw, eave - 0.5, STATION_WHEEL_Z - 1.6], [hw, eave - 0.1, STATION_WHEEL_Z + 1.6], DARK_STEEL);
  // loading floor guides and a name board over the mouth
  for (const s of [-1, 1]) {
    b.beam([s * 1.1, 0.3, z0 + 1], [s * 1.1, 0.3, 12], 0.07, STEEL);
    for (const z of [0, 5, 10]) b.box([s * 5.9 - 0.05, 0.3, z - 0.05], [s * 5.9 + 0.05, 1.4, z + 0.05], STEEL);
    b.beam([s * 5.9, 1.35, 0], [s * 5.9, 1.35, 10], 0.05, STEEL);
  }
  b.surf = SURF.paint;
  b.box([-3.4, eave - 1.15, z0 - 0.18], [3.4, eave - 0.2, z0 - 0.05], rgb('#f3f0e8'));

  if (valley) {
    // ticket hall on the side: low, flat-roofed, with a glazed front
    b.surf = SURF.concrete;
    b.box([hw, 0.3, 6], [hw + 8, 1.1, 22], CONCRETE);
    b.surf = SURF.boards;
    b.box([hw, 1.1, 6], [hw + 8, 4.3, 22], TIMBER, scaleRgb(TIMBER, 0.8));
    b.surf = SURF.glass;
    b.quad([hw + 8.03, 1.4, 7.2], [hw + 8.03, 1.4, 20.8], [hw + 8.03, 3.7, 20.8], [hw + 8.03, 3.7, 7.2], GLASS, [1, 0, 0], 0, 0.13);
    b.surf = SURF.steel;
    for (let z = 7.2; z <= 20.81; z += 3.4) b.box([hw + 8.0, 1.4, z - 0.07], [hw + 8.12, 3.7, z + 0.07], DARK_STEEL);
    b.surf = SURF.paint;
    b.box([hw - 0.2, 4.3, 5.6], [hw + 8.5, 4.6, 22.4], scaleRgb(accent, 0.8), scaleRgb(accent, 0.9));
    b.forceSnow = 2;
    b.surf = SURF.plain;
    b.box([hw, 4.6, 5.8], [hw + 8.3, 5.0, 22.2], scaleRgb(SNOW, 0.88), SNOW);
    b.forceSnow = null;
  } else {
    // viewing terrace with a railing, looking out over the valley
    b.surf = SURF.boards;
    b.box([hw, 0.3, 4], [hw + 7, 0.75, 22], TIMBER, scaleRgb(TIMBER, 1.1), 0.7);
    b.surf = SURF.steel;
    for (let z = 4; z <= 22.01; z += 3) b.box([hw + 6.9, 0.75, z - 0.05], [hw + 7, 1.85, z + 0.05], STEEL);
    b.beam([hw + 6.95, 1.85, 4], [hw + 6.95, 1.85, 22], 0.05, STEEL);
    b.beam([hw + 6.95, 1.3, 4], [hw + 6.95, 1.3, 22], 0.035, STEEL);
  }
  b.surf = SURF.plain;
}

/** Floor of a gondola cabin below its grip. */
export const CABIN_FLOOR_Y = -3.55;
const CABIN_ROOF = rgb('#eef0f2');
const TINT = rgb('#1c2a38');
const WHEEL_RED = rgb('#c4332b');

/**
 * A gondola cabin hanging from its grip at the origin; it travels along z.
 * 'eight' is the classic box with a band of glass; 'ten' is the newer cabin, glazed nearly to the
 * floor and wider at the shoulder; 'big' is the thirty-person cabin of a 3S, hung from a carriage
 * that rolls on two ropes. `far` gives the cabin as it is drawn from across the valley: the same
 * shape and colours in a few boxes.
 */
export function buildCabin(accent: RGB, kind: 'eight' | 'ten' | 'big' = 'eight', far = false): THREE.BufferGeometry {
  const b = new MeshBuilder();
  if (kind === 'eight') {
    const fl = CABIN_FLOOR_Y;
    const top = fl + 2.25;
    if (far) {
      b.surf = SURF.steel;
      b.box([-0.22, 0.02, -0.5], [0.22, 0.36, 0.5], DARK_STEEL);
      b.beam([0, 0.1, 0], [0, top + 0.5, 0], 0.08, STEEL);
      b.beam([-0.9, top + 0.5, 0], [0.9, top + 0.5, 0], 0.07, STEEL);
      b.surf = SURF.paint;
      b.box([-1.12, fl, -1.2], [1.12, fl + 0.8, 1.2], accent, scaleRgb(accent, 0.9));
      b.box([-1.02, fl - 0.14, -1.08], [1.02, fl, 1.08], scaleRgb(accent, 0.6));
      b.surf = SURF.glass;
      b.box([-1.1, fl + 0.8, -1.18], [1.1, top - 0.22, 1.18], GLASS, GLASS, 0, CABIN_GLOW);
      b.surf = SURF.paint;
      b.box([-1.14, top - 0.22, -1.22], [1.14, top, 1.22], CABIN_ROOF, CABIN_ROOF, 0.4);
      // the corner posts and the ski racks, as flat pieces on the faces they stand on
      b.surf = SURF.steel;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          b.quad([sx * 1.16, fl + 0.8, sz * 1.24], [sx * 1.16, fl + 0.8, sz * 1.13], [sx * 1.16, top - 0.22, sz * 1.13], [sx * 1.16, top - 0.22, sz * 1.24], DARK_STEEL, [sx, 0, 0]);
          b.quad([sx * 1.16, fl + 0.8, sz * 1.24], [sx * 1.05, fl + 0.8, sz * 1.24], [sx * 1.05, top - 0.22, sz * 1.24], [sx * 1.16, top - 0.22, sz * 1.24], DARK_STEEL, [0, 0, sz]);
        }
        for (const z of [-0.7, 0.7]) b.quad([sx * 1.26, fl + 0.25, z - 0.22], [sx * 1.26, fl + 0.25, z + 0.22], [sx * 1.26, fl + 0.6, z + 0.22], [sx * 1.26, fl + 0.6, z - 0.22], DARK_STEEL, [sx, 0, 0]);
      }
      return b.build();
    }
    // grip and hanger arm
    b.surf = SURF.steel;
    b.box([-0.22, 0.02, -0.5], [0.22, 0.36, 0.5], DARK_STEEL);
    b.beam([0, 0.1, 0], [0, top + 0.5, 0], 0.08, STEEL);
    b.beam([-0.9, top + 0.5, 0], [0.9, top + 0.5, 0], 0.07, STEEL);
    for (const s of [-1, 1]) b.beam([s * 0.9, top + 0.5, 0], [s * 0.9, top, 0], 0.06, STEEL);
    // body: painted lower shell, a band of glass all round, a roof
    b.surf = SURF.paint;
    b.box([-1.12, fl, -1.2], [1.12, fl + 0.8, 1.2], accent, scaleRgb(accent, 0.9));
    b.box([-1.02, fl - 0.14, -1.08], [1.02, fl, 1.08], scaleRgb(accent, 0.6));
    b.surf = SURF.glass;
    b.box([-1.1, fl + 0.8, -1.18], [1.1, top - 0.22, 1.18], GLASS, GLASS, 0, CABIN_GLOW);
    b.surf = SURF.paint;
    b.box([-1.14, top - 0.22, -1.22], [1.14, top, 1.22], CABIN_ROOF, CABIN_ROOF, 0.4);
    // corner posts and door split
    b.surf = SURF.steel;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box([sx * 1.1 - 0.05, fl + 0.8, sz * 1.18 - 0.05], [sx * 1.1 + 0.05, top - 0.22, sz * 1.18 + 0.05], DARK_STEEL);
    for (const s of [-1, 1]) b.box([s * 1.13 - 0.02, fl + 0.1, -0.03], [s * 1.13 + 0.02, top - 0.22, 0.03], DARK_STEEL);
    // ski racks on the doors
    for (const s of [-1, 1]) for (const z of [-0.7, 0.7]) b.box([s * 1.14, fl + 0.25, z - 0.22], [s * 1.26, fl + 0.6, z + 0.22], DARK_STEEL);
    return b.build();
  }
  const big = kind === 'big';
  // half width at the floor and at the shoulder, half length, height of the body
  const w0 = big ? 1.55 : 1.12;
  const w1 = big ? 1.8 : 1.32;
  const hl = big ? 2.25 : 1.36;
  const tall = big ? 2.75 : 2.4;
  const fl = big ? -5.3 : CABIN_FLOOR_Y - 0.1;
  const top = fl + tall;
  const sill = fl + (big ? 0.55 : 0.42);
  const P = (x: number, y: number, z: number): V3 => [x, y, z];

  if (far) {
    const body = big ? rgb('#20252c') : accent;
    const mid = fl + tall * 0.62;
    b.surf = SURF.steel;
    if (big) {
      for (const s of [-1, 1]) b.box([s * 0.55 - 0.16, 0.05, -1.7], [s * 0.55 + 0.16, 0.57, 1.7], DARK_STEEL);
      b.beam([0, -0.3, 0], [0, top + 0.05, 0], 0.13, STEEL);
    } else {
      b.box([-0.24, 0.02, -0.55], [0.24, 0.38, 0.55], DARK_STEEL);
      b.beam([0, 0.1, 0], [0, top + 0.02, 0], 0.09, STEEL);
    }
    b.surf = SURF.paint;
    b.box([-w0, fl - 0.16, -hl], [w0, sill, hl], body, scaleRgb(body, 0.92));
    if (big) b.box([-w0 - 0.02, sill - 0.16, -hl - 0.02], [w0 + 0.02, sill - 0.04, hl + 0.02], accent);
    b.surf = SURF.glass;
    for (const s of [-1, 1]) {
      b.quad(P(s * w0, sill, -hl), P(s * w0, sill, hl), P(s * w1, mid, hl), P(s * w1, mid, -hl), TINT, [s, 0.25, 0], 0, CABIN_GLOW);
      b.quad(P(s * w1, mid, -hl), P(s * w1, mid, hl), P(s * (w1 - 0.14), top - 0.2, hl), P(s * (w1 - 0.14), top - 0.2, -hl), TINT, [s, -0.2, 0], 0, CABIN_GLOW);
      b.quad(P(-w0, sill, s * hl), P(w0, sill, s * hl), P(w1, mid, s * hl), P(-w1, mid, s * hl), TINT, [0, 0, s], 0, CABIN_GLOW);
      b.quad(P(-w1, mid, s * hl), P(w1, mid, s * hl), P(w1 - 0.14, top - 0.2, s * hl), P(-w1 + 0.14, top - 0.2, s * hl), TINT, [0, 0, s], 0, CABIN_GLOW);
    }
    b.surf = SURF.paint;
    // The frame in the lift's colour, which is what the cabin looks like from across the valley: the belt at the
    // shoulder, and the corner pillars as flat strips on the two faces each one stands between.
    const fw = 0.12;
    const up = top - 0.2;
    for (const sx of [-1, 1]) {
      b.beam(P(sx * (w1 + 0.01), mid, -hl), P(sx * (w1 + 0.01), mid, hl), 0.045, accent);
      for (const sz of [-1, 1]) {
        const x0 = sx * (w0 + 0.03);
        const x1 = sx * (w1 + 0.03);
        const x2 = sx * (w1 - 0.11);
        const z = sz * (hl + 0.03);
        const zi = sz * (hl - fw);
        // on the long side
        b.quad(P(x0, sill, z), P(x0, sill, zi), P(x1, mid, zi), P(x1, mid, z), accent, [sx, 0.25, 0]);
        b.quad(P(x1, mid, z), P(x1, mid, zi), P(x2, up, zi), P(x2, up, z), accent, [sx, -0.2, 0]);
        // on the end
        b.quad(P(x0, sill, z), P(x0 - sx * fw, sill, z), P(x1 - sx * fw, mid, z), P(x1, mid, z), accent, [0, 0, sz]);
        b.quad(P(x1, mid, z), P(x1 - sx * fw, mid, z), P(x2 - sx * fw, up, z), P(x2, up, z), accent, [0, 0, sz]);
      }
    }
    b.box([-w1 + 0.1, top - 0.22, -hl - 0.04], [w1 - 0.1, top - 0.04, hl + 0.04], scaleRgb(body, 0.7), scaleRgb(body, 0.8));
    b.box([-w1 + 0.24, top - 0.04, -hl + 0.1], [w1 - 0.24, top + 0.06, hl - 0.1], CABIN_ROOF, CABIN_ROOF, 0.4);
    if (!big) {
      b.surf = SURF.steel;
      for (const s of [-1, 1]) for (const z of [-0.8, 0.8]) b.quad(P(s * (w0 + 0.16), fl + 0.1, z - 0.24), P(s * (w0 + 0.16), fl + 0.1, z + 0.24), P(s * (w0 + 0.16), fl + 0.5, z + 0.24), P(s * (w0 + 0.16), fl + 0.5, z - 0.24), DARK_STEEL, [s, 0, 0]);
    }
    return b.build();
  }

  if (big) {
    // the carriage: two bogies of four wheels on each rope, joined by a beam, and the haul rope's grip between them
    b.surf = SURF.steel;
    for (const s of [-1, 1]) {
      b.box([s * 0.55 - 0.16, 0.05, -1.7], [s * 0.55 + 0.16, 0.32, 1.7], DARK_STEEL);
      for (const z of [-1.4, -0.85, 0.85, 1.4]) b.wheel([s * 0.55, 0.3, z], [1, 0, 0], 0.27, 0.16, 10, STEEL, DARK_STEEL);
    }
    b.box([-0.75, -0.12, -0.45], [0.75, 0.22, 0.45], DARK_STEEL);
    b.box([-0.2, -0.5, -0.35], [0.2, -0.12, 0.35], STEEL);
    // the hanger: one arm down to a yoke over the roof
    b.beam([0, -0.3, 0], [0, top + 0.75, 0], 0.13, STEEL);
    b.beam([0, top + 0.75, -hl * 0.55], [0, top + 0.75, hl * 0.55], 0.11, STEEL);
    for (const s of [-1, 1]) b.beam([0, top + 0.75, s * hl * 0.55], [0, top + 0.05, s * hl * 0.55], 0.09, STEEL);
  } else {
    b.surf = SURF.steel;
    b.box([-0.24, 0.02, -0.55], [0.24, 0.38, 0.55], DARK_STEEL);
    b.beam([0, 0.1, 0], [0, top + 0.5, 0], 0.09, STEEL);
    b.beam([0, top + 0.5, -0.8], [0, top + 0.5, 0.8], 0.07, STEEL);
    for (const s of [-1, 1]) b.beam([0, top + 0.5, s * 0.8], [0, top + 0.02, s * 0.8], 0.06, STEEL);
  }

  // floor pan and a low painted sill, narrower than the shoulder; the big cabin is black with its trim in the lift's colour
  const body = big ? rgb('#20252c') : accent;
  b.surf = SURF.paint;
  b.box([-w0 + 0.08, fl - 0.16, -hl + 0.1], [w0 - 0.08, fl, hl - 0.1], scaleRgb(body, 0.55));
  b.box([-w0, fl, -hl], [w0, sill, hl], body, scaleRgb(body, 0.92));
  if (big) b.box([-w0 - 0.02, sill - 0.16, -hl - 0.02], [w0 + 0.02, sill - 0.04, hl + 0.02], accent);
  // dark glass from the sill to the roof, leaning out to the shoulder
  const mid = fl + tall * 0.62;
  b.surf = SURF.glass;
  for (const s of [-1, 1]) {
    b.quad(P(s * w0, sill, -hl), P(s * w0, sill, hl), P(s * w1, mid, hl), P(s * w1, mid, -hl), TINT, [s, 0.25, 0], 0, CABIN_GLOW);
    b.quad(P(s * w1, mid, -hl), P(s * w1, mid, hl), P(s * (w1 - 0.14), top - 0.2, hl), P(s * (w1 - 0.14), top - 0.2, -hl), TINT, [s, -0.2, 0], 0, CABIN_GLOW);
    b.quad(P(-w0, sill, s * hl), P(w0, sill, s * hl), P(w1, mid, s * hl), P(-w1, mid, s * hl), TINT, [0, 0, s], 0, CABIN_GLOW);
    b.quad(P(-w1, mid, s * hl), P(w1, mid, s * hl), P(w1 - 0.14, top - 0.2, s * hl), P(-w1 + 0.14, top - 0.2, s * hl), TINT, [0, 0, s], 0, CABIN_GLOW);
  }
  // the frame in the lift's colour: corner pillars following the glass, a belt at the shoulder, the door posts
  b.surf = SURF.paint;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.beam(P(sx * w0, sill, sz * hl), P(sx * w1, mid, sz * hl), 0.07, accent);
      b.beam(P(sx * w1, mid, sz * hl), P(sx * (w1 - 0.14), top - 0.2, sz * hl), 0.07, accent);
    }
    b.beam(P(sx * (w1 + 0.01), mid, -hl), P(sx * (w1 + 0.01), mid, hl), 0.045, accent);
    for (const z of big ? [-0.75, 0.75] : [0]) b.beam(P(sx * (w0 + 0.01), sill, z), P(sx * (w1 + 0.01), mid, z), 0.04, DARK_STEEL);
    if (big) for (const z of [-0.75, 0.75]) b.beam(P(sx * (w1 + 0.01), mid, z), P(sx * (w1 - 0.13), top - 0.2, z), 0.04, DARK_STEEL);
  }
  // roof: a dark cap with a pale top that carries the snow
  b.box([-w1 + 0.1, top - 0.22, -hl - 0.04], [w1 - 0.1, top - 0.04, hl + 0.04], scaleRgb(body, 0.7), scaleRgb(body, 0.8));
  b.box([-w1 + 0.24, top - 0.04, -hl + 0.1], [w1 - 0.24, top + 0.06, hl - 0.1], CABIN_ROOF, CABIN_ROOF, 0.4);
  // ski baskets outside the doors
  b.surf = SURF.steel;
  if (!big) for (const s of [-1, 1]) for (const z of [-0.8, 0.8]) b.box([s * (w0 + 0.02), fl + 0.1, z - 0.24], [s * (w0 + 0.16), fl + 0.5, z + 0.24], DARK_STEEL);
  return b.build();
}

/**
 * The glazed hall of the newest lifts: steel portals, glass to the eaves, and a dark roof shell
 * that curves down over the mouth, with a stripe of the lift's colour. Same local frame as the
 * others: the line leaves along -z, the floor is y = 0, the wheel is at STATION_WHEEL_Z.
 * @param wheelY height of the rope above the floor: a 3S hall is taller and wider
 */
export function addGlassStation(b: MeshBuilder, valley: boolean, accent: RGB, wheelY: number): void {
  const big = wheelY > 8.5;
  const hw = big ? 12.5 : 9.2;
  const z0 = big ? -9 : -7.5;
  const z1 = big ? 34 : 27;
  const eave = wheelY + (big ? 2.6 : 1.7);
  const crown = eave + (big ? 2.2 : 1.6);
  const SHELL = rgb('#2a3038');
  // Walls of glass with the hall's lamps behind them. A pane here is a hundred times a house window, so it gets a
  // fraction of a window's light: strongest low down where the lamps shine on the floor, and uneven from bay to bay.
  const HALL_GLOW = 0.028;
  const BAY_LIGHT = [1, 0.62, 0.86, 0.5, 0.95, 0.7, 0.55, 0.9];
  const transom = 1.0 + (eave - 1.0) * 0.4;

  b.surf = SURF.concrete;
  b.box([-hw - 1.4, -3, z0 - 1.2], [hw + 1.4, 0.3, z1 + 1.2], CONCRETE, scaleRgb(CONCRETE, 1.04), 0.85);
  b.box([-hw, 0.3, z0 + 3], [hw, 1.0, z1], CONCRETE);

  // portals along the hall, and glass between them from the low wall to the eaves
  const bays = big ? 8 : 6;
  const step = (z1 - z0 - 3) / bays;
  for (const s of [-1, 1]) {
    const x = s * hw;
    b.surf = SURF.glass;
    for (let k = 0; k < bays; k++) {
      const za = z0 + 3 + k * step;
      const zb = za + step;
      const lit = HALL_GLOW * BAY_LIGHT[(k + (s > 0 ? 3 : 0)) % BAY_LIGHT.length];
      b.quad([x + s * 0.02, 1.0, za], [x + s * 0.02, 1.0, zb], [x + s * 0.02, transom, zb], [x + s * 0.02, transom, za], GLASS, [s, 0, 0], 0, lit);
      b.quad([x + s * 0.02, transom, za], [x + s * 0.02, transom, zb], [x + s * 0.02, eave, zb], [x + s * 0.02, eave, za], GLASS, [s, 0, 0], 0, lit * 0.35);
    }
    b.surf = SURF.steel;
    for (let k = 0; k <= bays; k++) {
      const z = z0 + 3 + k * step;
      b.box([x - 0.14 + s * 0.08, -2, z - 0.14], [x + 0.14 + s * 0.08, eave, z + 0.14], DARK_STEEL);
    }
    for (const y of [transom, eave - 0.1]) b.box([x - 0.07 + s * 0.08, y - 0.07, z0 + 3], [x + 0.07 + s * 0.08, y + 0.07, z1], DARK_STEEL);
    // the mouth: a portal leg each side, well into the ground
    b.beam([x, -3, z0], [x, eave, z0], 0.34, DARK_STEEL);
  }
  // back wall: glass over a low wall, with a door
  b.surf = SURF.glass;
  for (let k = 0; k < 5; k++) {
    const xa = hw - (k * hw * 2) / 5;
    const xb = xa - (hw * 2) / 5;
    const lit = HALL_GLOW * BAY_LIGHT[(k + 5) % BAY_LIGHT.length];
    b.quad([xa, 1.0, z1 + 0.02], [xb, 1.0, z1 + 0.02], [xb, transom, z1 + 0.02], [xa, transom, z1 + 0.02], GLASS, [0, 0, 1], 0, lit);
    b.quad([xa, transom, z1 + 0.02], [xb, transom, z1 + 0.02], [xb, eave, z1 + 0.02], [xa, eave, z1 + 0.02], GLASS, [0, 0, 1], 0, lit * 0.35);
  }
  b.surf = SURF.steel;
  for (let x = -hw; x <= hw + 0.01; x += (hw * 2) / 5) b.box([x - 0.1, 0.3, z1 - 0.04], [x + 0.1, eave, z1 + 0.12], DARK_STEEL);
  b.box([-hw, transom - 0.07, z1 - 0.02], [hw, transom + 0.07, z1 + 0.1], DARK_STEEL);

  // the roof shell: flat on top, rounded down at the sides and over the mouth
  const over = 1.1;
  // a quarter of an ellipse from the lip, low and outside, up and in to the flat top
  const R = big ? 3.6 : 2.9;
  const arc = (a: number): [number, number] => [hw + over - R + Math.cos(a) * R, eave - 0.6 + Math.sin(a) * (crown - eave + 0.6)];
  const N = 6;
  for (const s of [-1, 1]) {
    for (let k = 0; k < N; k++) {
      const a0 = ((Math.PI / 2) * k) / N;
      const a1 = ((Math.PI / 2) * (k + 1)) / N;
      const [x0, y0] = arc(a0);
      const [x1, y1] = arc(a1);
      const am = (a0 + a1) / 2;
      b.surf = SURF.paint;
      b.quad([s * x0, y0, z0 - 3], [s * x0, y0, z1 + over], [s * x1, y1, z1 + over], [s * x1, y1, z0 - 3], SHELL, [s * Math.cos(am), Math.sin(am), 0]);
    }
    // the lower lip of the shell, in the lift's colour
    b.surf = SURF.paint;
    b.box([Math.min(s * (hw + over - 0.3), s * (hw + over + 0.12)), eave - 1.0, z0 - 3], [Math.max(s * (hw + over - 0.3), s * (hw + over + 0.12)), eave - 0.55, z1 + over], accent, scaleRgb(accent, 0.9));
  }
  const flat = arc(Math.PI / 2)[0];
  b.surf = SURF.paint;
  b.quad([-flat, crown, z0 - 3], [-flat, crown, z1 + over], [flat, crown, z1 + over], [flat, crown, z0 - 3], SHELL, [0, 1, 0]);
  b.forceSnow = 2;
  b.surf = SURF.plain;
  b.box([-flat + 0.2, crown, z0 - 2.6], [flat - 0.2, crown + 0.42, z1 + over - 0.3], scaleRgb(SNOW, 0.88), SNOW);
  b.forceSnow = null;
  // the nose over the mouth: the shell turns down to a visor, glazed beneath
  b.surf = SURF.paint;
  b.quad([-flat, crown, z0 - 3], [flat, crown, z0 - 3], [hw + over, eave + 0.2, z0 - 4.6], [-hw - over, eave + 0.2, z0 - 4.6], SHELL, [0, 0.6, -0.8]);
  // the gap between the visor and the rounded shoulders, closed
  for (const s of [-1, 1]) b.tri([s * flat, crown, z0 - 3], [s * (hw + over), eave - 0.6, z0 - 3], [s * (hw + over), eave + 0.2, z0 - 4.6], SHELL, SHELL, SHELL, [s * 0.7, 0.5, -0.5]);
  // the back of the shell
  b.quad([flat, crown, z1 + over], [-flat, crown, z1 + over], [-hw - over, eave - 0.6, z1 + over], [hw + over, eave - 0.6, z1 + over], SHELL, [0, 0, 1]);
  b.box([-hw - over, eave - 0.2, z0 - 4.7], [hw + over, eave + 0.2, z0 - 4.4], accent, scaleRgb(accent, 0.9));
  b.surf = SURF.glass;
  b.quad([-hw, eave - 0.1, z0 + 0.05], [hw, eave - 0.1, z0 + 0.05], [flat, crown - 0.1, z0 + 0.05], [-flat, crown - 0.1, z0 + 0.05], GLASS, [0, 0, -1], 0, HALL_GLOW * 0.35);
  b.surf = SURF.steel;
  b.beam([-hw, eave, z0], [hw, eave, z0], 0.34, DARK_STEEL);
  b.box([-hw, eave - 0.2, z1 - 0.2], [hw, eave + 0.15, z1 + 0.2], DARK_STEEL);

  // the drive: a red wheel under a machinery deck
  b.surf = SURF.paint;
  const wr = big ? 4.6 : 3.7;
  b.wheel([0, wheelY, STATION_WHEEL_Z], [0, 1, 0], wr, 0.26, 22, WHEEL_RED, scaleRgb(WHEEL_RED, 0.7));
  b.wheel([0, wheelY + 0.02, STATION_WHEEL_Z], [0, 1, 0], wr + 0.14, 0.1, 22, RUBBER);
  b.surf = SURF.steel;
  b.cylinder(0, STATION_WHEEL_Z, wheelY - 0.5, eave, 0.45, 0.45, 8, DARK_STEEL);
  b.box([-hw, eave - 0.55, STATION_WHEEL_Z - 1.8], [hw, eave - 0.15, STATION_WHEEL_Z + 1.8], DARK_STEEL);
  // loading floor guides, gates, and a name board over the mouth
  for (const s of [-1, 1]) {
    b.beam([s * 1.2, 0.3, z0 + 1], [s * 1.2, 0.3, 13], 0.07, STEEL);
    for (const z of [0, 4, 8, 12]) b.box([s * (hw - 2.6) - 0.05, 0.3, z - 0.05], [s * (hw - 2.6) + 0.05, 1.4, z + 0.05], STEEL);
    b.beam([s * (hw - 2.6), 1.35, 0], [s * (hw - 2.6), 1.35, 12], 0.05, STEEL);
  }
  b.surf = SURF.paint;
  b.box([-3.8, eave - 1.3, z0 - 0.2], [3.8, eave - 0.35, z0 - 0.06], rgb('#f3f0e8'));

  if (valley) {
    // ticket hall: a low glass box with a canopy in the lift's colour
    b.surf = SURF.concrete;
    b.box([hw, 0.3, 7], [hw + 9, 0.9, 24], CONCRETE);
    b.surf = SURF.glass;
    b.box([hw + 0.1, 0.9, 7.1], [hw + 8.9, 4.2, 23.9], GLASS, GLASS, 0, HALL_GLOW * 1.6);
    b.surf = SURF.steel;
    for (let z = 7; z <= 24.01; z += 3.4) b.box([hw + 8.86, 0.9, z - 0.08], [hw + 9.02, 4.2, z + 0.08], DARK_STEEL);
    for (const z of [7, 24]) for (let x = hw + 3; x <= hw + 9.01; x += 3) b.box([x - 0.08, 0.9, z - 0.1], [x + 0.08, 4.2, z + 0.1], DARK_STEEL);
    b.surf = SURF.paint;
    b.box([hw - 0.2, 4.2, 6.4], [hw + 9.8, 4.5, 24.6], SHELL, SHELL);
    b.box([hw + 9.5, 4.14, 6.4], [hw + 9.84, 4.56, 24.6], accent);
    b.forceSnow = 2;
    b.surf = SURF.plain;
    b.box([hw, 4.5, 6.7], [hw + 9.5, 4.86, 24.3], scaleRgb(SNOW, 0.88), SNOW);
    b.forceSnow = null;
  } else {
    // a terrace with a glass balustrade, looking out over the valley
    b.surf = SURF.concrete;
    b.box([hw, 0.3, 5], [hw + 8, 0.7, 24], CONCRETE, scaleRgb(CONCRETE, 1.05), 0.8);
    b.surf = SURF.glass;
    b.quad([hw + 7.95, 0.7, 5], [hw + 7.95, 0.7, 24], [hw + 7.95, 1.8, 24], [hw + 7.95, 1.8, 5], GLASS, [1, 0, 0]);
    b.surf = SURF.steel;
    for (let z = 5; z <= 24.01; z += 3.8) b.box([hw + 7.9, 0.7, z - 0.05], [hw + 8.02, 1.85, z + 0.05], DARK_STEEL);
    b.beam([hw + 7.96, 1.85, 5], [hw + 7.96, 1.85, 24], 0.05, DARK_STEEL);
  }
  b.surf = SURF.plain;
}
