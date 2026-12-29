import * as THREE from 'three/webgpu';
import { hash2 } from '../core/rng';
import { LIFT_TYPES, LiftTypeId, carrierCount, ropeSpeed } from '../sim/liftTypes';
import { LiftLine, lineAt, sampleLiftLine } from '../sim/liftLine';
import type { LiftRun } from '../sim/people';
import { Lift, runsInParts } from '../sim/resort';
import { BUILDING_SCALE } from './buildings';
import { JACKETS, wearOf } from './guests';
import { CABLE, CHAIR_SEAT_PITCH, CHAIR_SEAT_Y, HAUL_DROP, STATION_WHEEL_Z, TBAR_LENGTH, TRACK_GAP, addAngleStation, addDragStation, addGlassStation, addGondolaStation, addStation, addTower, buildCabin, buildChair, buildTBar } from './liftParts';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';
import { U } from './shared';
import { sendInstances, tune } from './tune';

const CARRIER_SCALE = 1.5;
const at5 = new Float32Array(5);
const RIDER_SCALE = 1.6;

type V3 = [number, number, number];

export interface LiftView {
  group: THREE.Group;
  /** everything that moves on the lift stays inside this ball */
  ball: THREE.Sphere;
  /**
   * @param eye where the picture is taken from: chairs and riders further from it than `farAt` are drawn in a few boxes (null: all in full)
   * @param seen false when the lift is out of the picture and too far outside it for a shadow to fall into it: nothing is placed
   */
  update(dt: number, bubblesDown: boolean, eye: THREE.Vector3 | null, seen: boolean): void;
  dispose(): void;
}

export interface LiftViewParts {
  material: THREE.Material;
  riderMaterial: THREE.Material;
  /** a person sitting, and one standing on skis */
  seated: THREE.BufferGeometry;
  standing: THREE.BufferGeometry;
  /** the same two rounded, for whoever is near */
  seatedFine: THREE.BufferGeometry;
  standingFine: THREE.BufferGeometry;
  /** and as they are drawn from across the valley */
  seatedFar: THREE.BufferGeometry;
  standingFar: THREE.BufferGeometry;
  /** beyond this distance from the eye a chair, a cabin and whoever rides it are drawn in a few boxes (as people on the snow are) */
  farAt: number;
  /** within this distance the riders are the rounded ones */
  fineAt: number;
  /** height of the ground, for people pulled up the snow */
  groundAt(x: number, z: number): number;
  /** the lift at work in the simulation: where its rope is and who sits on each carrier */
  stateOf?(liftId: number): LiftRun | undefined;
}

const PALETTE = JACKETS;
/** Which seat the first, second, ... person to board takes: from the middle outwards. */
const SEAT_ORDER: Record<number, number[]> = { 1: [0], 2: [0, 1], 3: [1, 0, 2], 4: [1, 2, 0, 3], 6: [2, 3, 1, 4, 0, 5], 8: [3, 4, 2, 5, 1, 6, 0, 7] };

/** One end of a conveyor lift: at the foot a gate to step on through and the attendant's hut; at the head a ramp to slide off and a post to stop it. Local -z looks along the belt. */
function addCarpetEnd(b: MeshBuilder, base: boolean, accent: RGB): void {
  const z = STATION_WHEEL_Z;
  const steel = rgb('#8f979e');
  // the drum the belt turns round, under a cover
  b.surf = SURF.paint;
  b.box([-0.62, -0.5, z - 0.1], [0.62, 0.42, z + 0.9], scaleRgb(accent, 0.85), accent, 0.6);
  b.surf = SURF.steel;
  b.box([-0.7, -0.5, z + 0.9], [0.7, 0.16, z + 2.2], steel, rgb('#aeb6bd'), 0.6);
  if (base) {
    // an arch to step on through, with the lift's colour on it, and rails that make a lane
    for (const s of [-1, 1]) b.box([s * 0.95 - 0.06, -0.5, z + 2.1], [s * 0.95 + 0.06, 2.3, z + 2.22], steel);
    b.surf = SURF.paint;
    b.box([-1.15, 2.3, z + 2.08], [1.15, 2.85, z + 2.24], scaleRgb(accent, 0.85), accent, 0.7);
    b.box([-0.8, 2.42, z + 2.24], [0.8, 2.72, z + 2.27], rgb('#f4e9c8'), rgb('#f4e9c8'), 0, 0.5);
    b.surf = SURF.steel;
    for (const s of [-1, 1]) {
      for (const zz of [z + 3.2, z + 5.4]) b.box([s * 1.1 - 0.04, -0.4, zz - 0.04], [s * 1.1 + 0.04, 0.95, zz + 0.04], steel);
      b.beam([s * 1.1, 0.9, z + 2.2], [s * 1.1, 0.9, z + 5.4], 0.035, steel);
    }
    // the attendant's hut
    const hx = 2.9;
    b.surf = SURF.boards;
    b.box([hx - 0.9, -1.5, z + 0.4], [hx + 0.9, 2.2, z + 2.2], rgb('#855838'), rgb('#6a4631'));
    b.surf = SURF.glass;
    b.quad([hx - 0.93, 1.1, z + 0.7], [hx - 0.93, 1.1, z + 1.9], [hx - 0.93, 1.9, z + 1.9], [hx - 0.93, 1.9, z + 0.7], rgb('#2c4257'), [-1, 0, 0], 0, 0.6);
    b.surf = SURF.paint;
    b.box([hx - 1.1, 2.2, z + 0.2], [hx + 1.1, 2.4, z + 2.4], scaleRgb(accent, 0.85), accent);
    b.forceSnow = 2;
    b.surf = SURF.plain;
    b.box([hx - 1.0, 2.4, z + 0.3], [hx + 1.0, 2.72, z + 2.3], rgb('#dfe3e8'), rgb('#f5f8fc'));
    b.forceSnow = null;
  } else {
    // a post with a stop button and a lamp, and a board of the lift's colour
    b.surf = SURF.steel;
    b.box([1.0, -0.5, z + 0.3], [1.12, 1.5, z + 0.42], steel);
    b.surf = SURF.paint;
    b.box([0.94, 1.1, z + 0.26], [1.18, 1.36, z + 0.3], rgb('#c8402f'));
    b.surf = SURF.plain;
    b.box([0.98, 1.5, z + 0.28], [1.14, 1.68, z + 0.44], rgb('#f3e2b4'), rgb('#3a3a3a'), 0, 1);
    b.surf = SURF.paint;
    // (the way off is straight ahead: a short fence either side keeps people from stepping off sideways)
    for (const s of [-1, 1]) {
      for (const zz of [z + 0.9, z + 3.4]) b.box([s * 1.3 - 0.05, -0.4, zz - 0.05], [s * 1.3 + 0.05, 1.0, zz + 0.05], scaleRgb(accent, 0.9));
      b.box([s * 1.3 - 0.03, 0.55, z + 0.9], [s * 1.3 + 0.03, 0.95, z + 3.4], scaleRgb(accent, 0.85), accent);
    }
  }
  b.surf = SURF.plain;
}

/** Chairs and cabins are built once per kind and shared by every lift that uses them. */
const carrierCache = new Map<string, THREE.BufferGeometry>();
function carrierGeometry(type: LiftTypeId, bubble: 'none' | 'up' | 'down', heated: boolean, far: boolean): THREE.BufferGeometry {
  const key = `${type}|${bubble}|${heated ? 1 : 0}|${far ? 1 : 0}`;
  let g = carrierCache.get(key);
  if (!g) {
    const t = LIFT_TYPES[type];
    const accent = rgb(t.accent);
    g = t.family === 'cabin' ? buildCabin(accent, t.look === 'tricable' ? 'big' : t.look === 'glass' ? 'ten' : 'eight', far) : t.family === 'drag' ? buildTBar(accent) : buildChair(accent, { seats: t.seats, bubble, heated, far });
    carrierCache.set(key, g);
  }
  return g;
}

/** One lift as drawn: stations, towers, cables, and the chairs, cabins or T-bars moving along them. */
function createLiftView(L: Lift, parts: LiftViewParts): LiftView {
  const type = LIFT_TYPES[L.type];
  const accent = rgb(type.accent);
  const offset = type.lineOffset;
  const tri = type.look === 'tricable';
  const S = BUILDING_SCALE;
  const m = L.stations.length;

  const b = new MeshBuilder();
  // stations, turned so the line leaves along their own -z and placed so the bullwheel sits on the line's end
  const station = (at: { x: number; y: number; z: number }, dx: number, dz: number, valley: boolean) => {
    const rot = Math.atan2(-dx, -dz);
    const ox = Math.sin(rot) * STATION_WHEEL_Z * S;
    const oz = Math.cos(rot) * STATION_WHEEL_Z * S;
    b.push(new THREE.Matrix4().makeTranslation(at.x - ox, at.y, at.z - oz).multiply(new THREE.Matrix4().makeRotationY(rot)).multiply(new THREE.Matrix4().makeScale(S, S, S)));
    if (type.look === 'timber') addGondolaStation(b, valley, accent);
    else if (type.look === 'glass' || tri) addGlassStation(b, valley, accent, type.cableHeight / S);
    else if (type.look === 'carpet') addCarpetEnd(b, valley, accent);
    else if (L.type === 'drag') addDragStation(b, valley, accent);
    // express chairs slow down inside a full station at both ends
    else addStation(b, valley || L.type !== 'chair', accent);
    b.pop();
  };
  station(L.base, L.base.outx, L.base.outz, true);
  station(L.top, -L.top.inx, -L.top.inz, false);
  for (let i = 1; i < m - 1; i++) {
    const st = L.stations[i];
    b.push(new THREE.Matrix4().makeTranslation(st.x, st.y, st.z).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(st.inx + st.outx, st.inz + st.outz))).multiply(new THREE.Matrix4().makeScale(S, S, S)));
    addAngleStation(b, accent, type.cableHeight / S, tri ? 9 : type.family === 'cabin' ? 6.4 : 5.2);
    b.pop();
  }
  L.towers.forEach((t, i) => addTower(b, t, t.ux, t.uz, offset, accent, i, tri));
  b.surf = SURF.steel;

  // the cable: hung between supports, drawn as short straight pieces on each side
  const line: LiftLine = sampleLiftLine(L);
  const carpet = type.look === 'carpet';
  if (carpet) {
    // no rope: a belt of ribbed rubber lying on the snow between two low kerbs, from one end to the other
    const step = 2.5;
    const pts: V3[] = [];
    for (let s = 0; s < line.total; s += step) {
      lineAt(line, s, at5);
      pts.push([at5[0], parts.groundAt(at5[0], at5[2]) + 0.2, at5[2]]);
    }
    lineAt(line, line.total, at5);
    pts.push([at5[0], parts.groundAt(at5[0], at5[2]) + 0.2, at5[2]]);
    const belt = rgb('#2a2d31');
    for (let k = 0; k < pts.length - 1; k++) {
      const p = pts[k];
      const q = pts[k + 1];
      const l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
      const nx = (q[2] - p[2]) / l;
      const nz = -(q[0] - p[0]) / l;
      const o = (v: V3, w: number, up = 0): V3 => [v[0] + nx * w, v[1] + up, v[2] + nz * w];
      b.surf = SURF.paint;
      b.quad(o(p, -0.42), o(p, 0.42), o(q, 0.42), o(q, -0.42), k % 2 ? belt : rgb('#33373c'), [0, 1, 0]);
      // the bed it runs on, and a kerb either side with a stripe of the lift's colour
      b.surf = SURF.steel;
      for (const s of [-1, 1]) {
        b.quad(o(p, s * 0.42, 0.02), o(q, s * 0.42, 0.02), o(q, s * 0.78, 0.14), o(p, s * 0.78, 0.14), rgb('#aeb6bd'), [0, 1, 0], 0.3);
        b.quad(o(p, s * 0.78, 0.14), o(q, s * 0.78, 0.14), o(q, s * 0.78, -0.6), o(p, s * 0.78, -0.6), rgb('#8f979e'), [nx * s, 0, nz * s]);
        b.beam(o(p, s * 0.6, 0.1), o(q, s * 0.6, 0.1), 0.03, accent);
      }
    }
  }
  const thick = type.family === 'cabin' ? 0.12 : L.type === 'drag' ? 0.06 : 0.09;
  /** a point on the rope of one side: `out` metres further from the line, `drop` metres lower */
  const side = (i: number, s: number, out = 0, drop = 0): V3 => [line.pos[i * 3] - line.tan[i * 2 + 1] * (offset * s + out), line.pos[i * 3 + 1] - drop, line.pos[i * 3 + 2] + line.tan[i * 2] * (offset * s + out)];
  for (let k = 0; k < (carpet ? 0 : line.knots.length - 1); k++) {
    const i0 = line.knots[k];
    const i1 = line.knots[k + 1];
    const pieces = Math.max(3, Math.min(10, Math.round((line.cum[i1] - line.cum[i0]) / 20)));
    for (const s of [-1, 1]) {
      for (let q = 0; q < pieces; q++) {
        const a = i0 + Math.round(((i1 - i0) * q) / pieces);
        const c = i0 + Math.round(((i1 - i0) * (q + 1)) / pieces);
        if (c <= a) continue;
        if (tri) {
          // two ropes to roll on, and the thinner one that pulls between and below them
          for (const o of [-TRACK_GAP, TRACK_GAP]) b.beam(side(a, s, o), side(c, s, o), 0.17, CABLE);
          b.beam(side(a, s, 0, HAUL_DROP), side(c, s, 0, HAUL_DROP), 0.1, CABLE);
        } else b.beam(side(a, s), side(c, s), thick, CABLE);
      }
    }
  }
  const total = line.total;

  const staticGeo = b.build();
  const staticMesh = new THREE.Mesh(staticGeo, parts.material);
  staticMesh.castShadow = true;
  staticMesh.receiveShadow = true;

  const bubble = L.addons.includes('bubble');
  const heated = L.addons.includes('heated');
  const geoUp = carrierGeometry(L.type, bubble ? 'up' : 'none', heated, false);
  const geoDown = bubble ? carrierGeometry(L.type, 'down', heated, false) : geoUp;
  const farUp = carrierGeometry(L.type, bubble ? 'up' : 'none', heated, true);
  const farDown = bubble ? carrierGeometry(L.type, 'down', heated, true) : farUp;
  const nCarriers = carrierCount(type, total, L.paceNow);

  // Everything that moves on the lift stays inside one ball round its line, so that out of the
  // picture none of it is drawn; and each chair, cabin and rider is drawn in full or, from across
  // the valley, in a few boxes, by its own distance from the eye. Only what is there is drawn:
  // an empty seat costs nothing.
  const ball = new THREE.Sphere();
  {
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    for (let i = 0; i < line.count; i++) box.expandByPoint(p.set(line.pos[i * 3], line.pos[i * 3 + 1], line.pos[i * 3 + 2]));
    box.getBoundingSphere(ball);
    ball.radius += 16;
  }
  const instanced = (geo: THREE.BufferGeometry, material: THREE.Material, n: number, shadow: boolean): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geo, material, Math.max(1, n));
    mesh.castShadow = shadow;
    mesh.boundingSphere = ball;
    mesh.count = 0;
    mesh.visible = false;
    return mesh;
  };
  const carriers = instanced(geoUp, parts.material, nCarriers, true);
  const carriersFar = instanced(farUp, parts.material, nCarriers, true);

  const group = new THREE.Group();
  group.add(staticMesh, carriers, carriersFar);

  // people show on open chairs and on T-bars; cabins hide theirs
  const drag = L.type === 'drag';
  const seats = type.family === 'cabin' ? 0 : type.seats;
  let riders: THREE.InstancedMesh | null = null;
  let ridersFar: THREE.InstancedMesh | null = null;
  let ridersFine: THREE.InstancedMesh | null = null;
  const maxRiders = nCarriers * seats;
  /** the colour of whoever sits on each seat while the simulation does not say who it is */
  const seatCol = new Float32Array(Math.max(1, maxRiders) * 3);
  if (seats) {
    const coloured = (mesh: THREE.InstancedMesh): THREE.InstancedMesh => {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, maxRiders) * 3).fill(1), 3);
      return mesh;
    };
    riders = coloured(instanced(drag || carpet ? parts.standing : parts.seated, parts.riderMaterial, maxRiders, true));
    ridersFine = coloured(instanced(drag || carpet ? parts.standingFine : parts.seatedFine, parts.riderMaterial, maxRiders, true));
    // (as with people on the snow: far off a few boxes, and no shadow)
    ridersFar = coloured(instanced(drag || carpet ? parts.standingFar : parts.seatedFar, parts.riderMaterial, maxRiders, false));
    const tmpC = new THREE.Color();
    for (let i = 0; i < maxRiders; i++) {
      tmpC.set(PALETTE[Math.floor(hash2(i, 7 + L.id, 3) * PALETTE.length)]);
      seatCol[i * 3] = Math.max(tmpC.r, 0.02);
      seatCol[i * 3 + 1] = Math.max(tmpC.g, 0.02);
      seatCol[i * 3 + 2] = Math.max(tmpC.b, 0.02);
    }
    group.add(riders, ridersFar, ridersFine);
  }

  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const off = new THREE.Vector3();
  const scl = new THREE.Vector3(CARRIER_SCALE, CARRIER_SCALE, CARRIER_SCALE);
  const rScl = new THREE.Vector3(RIDER_SCALE, RIDER_SCALE, RIDER_SCALE);
  const at = new Float32Array(5);
  let travel = (L.id * 17) % type.spacing;
  let clock = L.id * 3.1;
  /** 1 while the line runs, easing to 0 when it is stopped */
  let pace = L.status === 'running' ? 1 : 0;
  let shownDown = false;
  // a gondola in sections: which stretch each cabin is on and which way, and whether it was kept in the
  // station when it came to a stretch that stands still (it is drawn again once it has passed a station)
  const inParts = runsInParts(L);
  const lastLeg = new Int16Array(inParts ? nCarriers : 0).fill(-1);
  const garaged = new Uint8Array(inParts ? nCarriers : 0);
  // how many are placed this frame: carriers in full and far off, riders in full and far off
  let nc = 0;
  let fc = 0;
  let nr = 0;
  let fr = 0;
  let gr = 0;
  let near: THREE.Vector3 | null = null;
  /** Put a rider where `mtx` says, in full or as from far off; `who` when the simulation says who it is, else the seat's own colour. */
  const seatRider = (far: boolean, who: { look: number; kind: number; board?: boolean } | null, seatIndex: number) => {
    const p = mtx.elements;
    const fine = !far && near !== null && (p[12] - near.x) ** 2 + (p[13] - near.y) ** 2 + (p[14] - near.z) ** 2 < parts.fineAt ** 2;
    const mesh = far ? ridersFar! : fine ? ridersFine! : riders!;
    const i = far ? fr++ : fine ? gr++ : nr++;
    mesh.setMatrixAt(i, mtx);
    if (who) wearOf(who, mesh.instanceColor!, i);
    else mesh.instanceColor!.setXYZ(i, seatCol[seatIndex * 3], seatCol[seatIndex * 3 + 1], seatCol[seatIndex * 3 + 2]);
  };
  const shown = (mesh: THREE.InstancedMesh | null, n: number) => {
    if (!mesh) return;
    mesh.count = n;
    mesh.visible = n > 0;
    if (n === 0) return;
    sendInstances(mesh);
  };

  const seatOrder = SEAT_ORDER[seats] ?? Array.from({ length: seats }, (_, i) => i);
  const update = (dt: number, bubblesDown: boolean, eye: THREE.Vector3 | null, seen: boolean) => {
    // with the simulation running, the rope and the riders are its: this only draws them
    const run = parts.stateOf?.(L.id);
    const live = run && run.n === nCarriers ? run : null;
    if (live) {
      travel = live.travel % (total * 2);
    } else {
      const want = L.status === 'running' ? 1 : 0;
      pace += (want - pace) * Math.min(1, dt * 0.9);
      if (Math.abs(want - pace) < 0.003) pace = want;
      travel = (travel + dt * ropeSpeed(type, L.paceNow) * pace) % (total * 2);
    }
    clock += dt;
    // (the rope has moved on; with nobody to see it, nothing is placed)
    if (!seen) return;
    const down = bubble && bubblesDown;
    if (down !== shownDown) {
      shownDown = down;
      carriers.geometry = down ? geoDown : geoUp;
      carriersFar.geometry = down ? farDown : farUp;
    }
    // a stopped lift has been cleared of people
    const load = (L.load ?? 0.6) * (L.status === 'running' ? 1 : 0);
    const sway = 0.035 + (L.windNow > 0 ? Math.min(0.12, L.windNow / 700) : 0);
    const split = eye !== null && tune.liftFar;
    const far2 = (tune.liftFarAt || parts.farAt) ** 2;
    nc = fc = nr = fr = gr = 0;
    near = eye;
    for (let k = 0; k < nCarriers; k++) {
      const s = (k * ((total * 2) / nCarriers) + travel) % (total * 2);
      const upward = s < total;
      lineAt(line, upward ? s : total * 2 - s, at);
      const sideSign = upward ? 1 : -1;
      pos.set(at[0] - at[4] * offset * sideSign, at[1], at[2] + at[3] * offset * sideSign);
      const far = split && pos.distanceToSquared(eye!) > far2;
      const heading = upward ? Math.atan2(at[3], at[4]) : Math.atan2(-at[3], -at[4]);
      e.set(Math.sin(clock * 1.1 + k * 1.7) * sway, heading, drag ? 0 : Math.sin(clock * 0.8 + k * 2.3) * sway * 0.6, 'YXZ');
      q.setFromEuler(e);
      if (carpet) {
        // nothing is carried round: whoever stands on the belt is carried up it
        const on = live ? live.aboard[k] : null;
        const taken = upward && (on ? on.length > 0 : hash2(k, 0, 21 + L.id) < load);
        if (riders && taken) {
          off.set(at[0], parts.groundAt(at[0], at[2]) + 0.22, at[2]);
          e.set(0, heading, 0, 'YXZ');
          q.setFromEuler(e);
          mtx.compose(off, q, rScl);
          seatRider(far, on ? on[0] : null, k * seats);
        }
        continue;
      }
      if (drag) {
        // a T-bar in use is drawn out to the riders' hips; an empty one is reeled in
        const on = live ? live.aboard[k] : null;
        const taken = on ? on.length > 0 : upward && hash2(k, 0, 21 + L.id) < load;
        const bx = pos.x - at[3] * 1.7;
        const bz = pos.z - at[4] * 1.7;
        const g = taken ? parts.groundAt(bx, bz) : 0;
        const reach = taken ? Math.max(1.2, pos.y - (g + 1.25)) : 1.5;
        scl.set(CARRIER_SCALE, reach / TBAR_LENGTH, taken ? (1.7 / 1.15) * 1 : 0.5);
        e.set(0, heading, 0, 'YXZ');
        q.setFromEuler(e);
        mtx.compose(pos, q, scl);
        if (far) carriersFar.setMatrixAt(fc++, mtx);
        else carriers.setMatrixAt(nc++, mtx);
        if (riders) {
          for (let seat = 0; seat < seats; seat++) {
            if (!(taken && (on ? seat < on.length : seat === 0 || hash2(k, 1, 21 + L.id) < 0.75))) continue;
            const lat = (seat - 0.5) * 0.95;
            off.set(bx - at[4] * lat * sideSign, g, bz + at[3] * lat * sideSign);
            mtx.compose(off, q, rScl);
            seatRider(far, on ? on[seat] : null, k * seats + seat);
          }
        }
        continue;
      }
      if (inParts) {
        const d = upward ? s : total * 2 - s;
        let leg = 0;
        while (leg < L.sections.length - 1 && d >= line.stationAt[leg + 1]) leg++;
        const code = upward ? leg : leg + 64;
        if (code !== lastLeg[k]) {
          lastLeg[k] = code;
          garaged[k] = L.sections[leg].status === 'running' ? 0 : 1;
        }
        // (one with people in it is on its way to set them down)
        if (garaged[k] && !(live && live.aboard[k].length)) continue;
      }
      mtx.compose(pos, q, scl);
      if (far) carriersFar.setMatrixAt(fc++, mtx);
      else carriers.setMatrixAt(nc++, mtx);
      if (riders) {
        // the people on a chair are the ones who boarded it
        const on = live ? live.aboard[k] : null;
        for (let nth = 0; nth < seats; nth++) {
          const seat = seatOrder[nth];
          const taken = !down && (on ? nth < on.length : upward && hash2(k, seat, 21 + L.id) < load);
          if (!taken) continue;
          off.set((seat - (seats - 1) / 2) * CHAIR_SEAT_PITCH * CARRIER_SCALE, CHAIR_SEAT_Y * CARRIER_SCALE, 0.02).applyQuaternion(q);
          mtx.compose(off.add(pos), q, rScl);
          seatRider(far, on ? on[nth] : null, k * seats + nth);
        }
      }
    }
    shown(carriers, nc);
    shown(carriersFar, fc);
    shown(riders, nr);
    shown(ridersFar, fr);
    shown(ridersFine, gr);
  };
  update(0, false, null, true);

  return {
    group,
    ball,
    update,
    dispose() {
      staticGeo.dispose();
      carriers.dispose();
      carriersFar.dispose();
      riders?.dispose();
      ridersFar?.dispose();
      ridersFine?.dispose();
    },
  };
}

export interface LiftViews {
  group: THREE.Group;
  /** bring what is drawn in line with the resort's lifts: add new ones, drop removed ones, rebuild changed ones */
  sync(lifts: Lift[]): void;
  /** @param camera the eye: lifts out of its picture are not placed, and what is far from it is drawn in a few boxes */
  update(dt: number, camera?: THREE.Camera): void;
  /** weather that brings the bubbles down over the riders */
  bubblesDown: boolean;
}

/** A lift is redrawn only when something visible about it changed. */
function signature(l: Lift): string {
  let s = `${l.type}|${l.addons.join('+')}|${l.paceNow}`;
  for (const p of l.stations) s += `|${p.x.toFixed(1)},${p.y.toFixed(2)},${p.z.toFixed(1)}`;
  for (const t of l.towers) s += `|${t.x.toFixed(1)},${t.y.toFixed(2)},${t.height.toFixed(2)}`;
  return s;
}

/** A lift this far outside the picture can still throw the shadow of a chair into it when the sun is low. */
const SHADOW_REACH = 260;
/** how far below a lift the ground its shadow falls on can lie, in metres: more than any mountain here is high */
const SHADOW_DROP = 4000;

export function createLiftViews(parts: LiftViewParts): LiftViews {
  const group = new THREE.Group();
  const views = new Map<number, { view: LiftView; sig: string }>();
  const frustum = new THREE.Frustum();
  const pm = new THREE.Matrix4();
  const wide = new THREE.Sphere();
  /**
   * Can the shadow of what lies in this ball fall into the picture? The ball is followed away from the light,
   * ball by ball, down to below any ground there is; beyond a count of steps (a sun on the horizon) the answer is yes.
   */
  const shadowInSight = (ball: THREE.Sphere): boolean => {
    const d = U.lightDir.value as THREE.Vector3;
    const step = Math.max(40, ball.radius);
    const length = (2 * ball.radius + SHADOW_DROP) / Math.max(0.02, d.y);
    const steps = Math.ceil(length / step);
    if (steps > 32) return true;
    // (balls a radius apart, a little larger, cover the whole sweep; and the shadow's soft edge)
    wide.radius = step * 1.12 + 30;
    for (let s = 0; s <= steps; s++) {
      wide.center.copy(ball.center).addScaledVector(d, -s * step);
      if (frustum.intersectsSphere(wide)) return true;
    }
    return false;
  };
  const out: LiftViews = {
    group,
    bubblesDown: false,
    sync(lifts) {
      const alive = new Set<number>();
      for (const l of lifts) {
        alive.add(l.id);
        const sig = signature(l);
        const have = views.get(l.id);
        if (have && have.sig === sig) continue;
        if (have) {
          group.remove(have.view.group);
          have.view.dispose();
        }
        const view = createLiftView(l, parts);
        group.add(view.group);
        views.set(l.id, { view, sig });
      }
      for (const [id, have] of views) {
        if (alive.has(id)) continue;
        group.remove(have.view.group);
        have.view.dispose();
        views.delete(id);
      }
    },
    update(dt, camera) {
      const cull = camera !== undefined && tune.liftCull;
      if (camera) {
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
      }
      for (const v of views.values()) {
        let seen = true;
        if (cull) {
          wide.copy(v.view.ball);
          wide.radius += SHADOW_REACH;
          seen = frustum.intersectsSphere(wide);
        }
        // Not placed is not yet not drawn: the sun's picture is taken from elsewhere. A lift goes into neither
        // while nothing of it, and nothing of its shadow wherever that may fall, can be in the picture.
        v.view.group.visible = seen || !cull || !tune.unseen || shadowInSight(v.view.ball);
        v.view.update(dt, out.bubblesDown, camera ? camera.position : null, seen);
      }
    },
  };
  return out;
}
