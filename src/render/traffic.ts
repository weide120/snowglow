import * as THREE from 'three/webgpu';
import { sendInstances } from './tune';
import { Fn, float, mix, positionGeometry, smoothstep, vec3 } from 'three/tsl';
import { HOUSE_SCALE } from '../gen/houses';
import { roadwayOf } from '../gen/roadway';
import { World } from '../gen/terrain';
import { BUS_HEAD, BUS_TAIL, CAR_PAINT, HEAD_LAMPS, SNOW_ON, TAIL_LAMPS, buildBus, buildCap, buildCar, buildWheel, createCarMaterial } from './cars';
import { BUS_KIND, BusAt, CAR_KINDS, Driving, Lot, Pose, Walkers, createDriving } from './driving';
import type { V3 } from './meshBuilder';
import { N, U } from './shared';

/**
 * The cars, the buses and what stands parked, as they are seen. Where they are is `driving.ts`;
 * here every kind of thing is one mesh, set out anew each frame.
 */
export interface Traffic {
  group: THREE.Group;
  driving: Driving;
  /** is this place on a road or by it? Whoever is there is one of the walkers */
  nearRoad(x: number, z: number): boolean;
  setLots(list: Lot[]): void;
  setStops(list: readonly number[]): void;
  /** `dt`: seconds of the game's time; `village`: the share of the places by the village that are taken; `snowing`: how hard it snows down there, 0..1 */
  update(dt: number, hour: number, village: number, buses: readonly BusAt[] | undefined, walkers: Walkers, snowing: number, camera: THREE.Camera): void;
}

const S = HOUSE_SCALE;
/** Rounded cars with turning wheels within this distance, m; and nothing at all beyond the second. */
const FINE = 230;
const LAST = 3600;
const CAP = 460;

export function createTraffic(world: World): Traffic | null {
  const road = roadwayOf(world);
  if (!road) return null;
  const driving = createDriving(world, road);
  const group = new THREE.Group();
  const paint = createCarMaterial();
  const make = (g: THREE.BufferGeometry, material: THREE.Material, cap: number, shadow: boolean, colour = true): THREE.InstancedMesh => {
    const m = new THREE.InstancedMesh(g, material, cap);
    if (colour) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    m.frustumCulled = false;
    m.count = 0;
    m.visible = false;
    group.add(m);
    return m;
  };
  const near = CAR_KINDS.map((_, k) => make(buildCar(k, true), paint, 200, true));
  const plain = CAR_KINDS.map((_, k) => make(buildCar(k, false), paint, CAP, true));
  const bus = make(buildBus(), paint, 8, true);
  const wheels = make(buildWheel(), paint, 900, true);
  const caps = make(buildCap(), paint, 900, false);
  // brake lights and blinkers: they shine by day as well
  const shine = new THREE.MeshBasicNodeMaterial();
  shine.colorNode = vec3(1);
  const signal = make(new THREE.BoxGeometry(1, 1, 1), shine, 420, false);
  // the headlights' pools on the road after dark
  const beam = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  beam.colorNode = Fn(() => vec3(1, 0.86, 0.6).mul((U.lamps as N).mul(0.42)))();
  beam.opacityNode = Fn(() => {
    // (a cone from the bumper, wide and faint at its end)
    const z: N = positionGeometry.z;
    const wide: N = mix(float(0.22), float(1), z);
    return smoothstep(1, 0.1, positionGeometry.x.abs().div(wide)).mul(smoothstep(1, 0.15, z)).mul(smoothstep(0, 0.06, z));
  })();
  const sheet = new THREE.PlaneGeometry(2, 1, 4, 8).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
  const beams = make(sheet, beam, 48, false, false);
  beams.renderOrder = 2;
  const all = [...near, ...plain, bus, wheels, caps, signal, beams];

  // where somebody on foot matters to a driver: within a few metres of a road
  const CELL = 8;
  const half = world.size / 2;
  const cells = Math.ceil(world.size / CELL);
  const byRoad = new Uint8Array(cells * cells);
  const mark = (x: number, z: number, r: number): void => {
    for (let dz = -r; dz <= r; dz += CELL) for (let dx = -r; dx <= r; dx += CELL) {
      const i = Math.floor((x + dx + half) / CELL);
      const j = Math.floor((z + dz + half) / CELL);
      if (i >= 0 && j >= 0 && i < cells && j < cells) byRoad[j * cells + i] = 1;
    }
  };
  for (let i = 0; i < road.n; i++) mark(road.r[i * 2], road.r[i * 2 + 1], 10);
  const main = byRoad.slice();

  const m = new THREE.Matrix4();
  const w = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(S, S, S);
  const one = new THREE.Vector3();
  const frame = (p: Pose): void => {
    e.set(p.pitch, p.yaw, p.roll, 'YXZ');
    m.compose(pos.set(p.x, p.y, p.z), q.setFromEuler(e), scl);
  };
  /** put one more of a mesh, set in the present frame at x, y, z (the model's measure), turned and scaled */
  const add = (mesh: THREE.InstancedMesh, x: number, y: number, z: number, rx: number, ry: number, sx: number, sy: number, sz: number, c?: readonly number[]): void => {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    e.set(rx, ry, 0, 'YXZ');
    w.compose(pos.set(x, y, z), q.setFromEuler(e), one.set(sx, sy, sz)).premultiply(m);
    if (c) mesh.instanceColor!.setXYZ(mesh.count, c[0], c[1], c[2]);
    mesh.setMatrixAt(mesh.count++, w);
  };
  const wheel = (long: number, out: number, r: number, spin: number, steer: number): void => {
    for (const x of [-1, 1]) {
      add(wheels, x * out, r, long, spin, steer, r * 0.62, r, r);
      add(wheels, x * out, r, -long, spin, 0, r * 0.62, r, r);
    }
  };
  const RED = [1.7, 0.035, 0.02];
  const AMBER = [2.6, 1.0, 0.06];
  /** lamps of whoever drives: a little by day, bright after dark; red at the back, brighter when braking */
  const lights = (head: V3, tail: V3, w: number, brake: boolean, night: number): void => {
    const h = 1.1 + night * 2.6;
    const t = 0.3 + night * 0.12;
    for (const s of [-1, 1]) {
      add(signal, s * head[0], head[1], head[2], 0, 0, w * 1.5, w * 0.62, 0.03, [h, h * 0.92, h * 0.74]);
      add(signal, s * tail[0], tail[1], tail[2] - 0.045, 0, 0, w, w, 0.03, brake ? RED : [t, t * 0.02, t * 0.012]);
    }
  };
  let blinkAt = 0;
  /** snow that has come down lately, in the drivers' clock: each parked car carries what fell since it was left */
  let fallen = 0;
  const log: [number, number][] = [[0, 0]];
  const fallenSince = (t: number): number => {
    let base = 0;
    for (const [at, f] of log) if (at <= t) base = f;
    return Math.min(1, fallen - base);
  };
  let logged = 0;

  return {
    group,
    driving,
    nearRoad(x, z) {
      const i = Math.floor((x + half) / CELL);
      const j = Math.floor((z + half) / CELL);
      return i >= 0 && j >= 0 && i < cells && j < cells && byRoad[j * cells + i] > 0;
    },
    setLots(list) {
      driving.setLots(list);
      byRoad.set(main);
      for (const l of list) for (let i = 0; i < l.line.length; i += 2) mark(l.line[i], l.line[i + 1], 6);
    },
    setStops: (list) => driving.setStops(list),
    update(dt, hour, village, buses, walkers, snowing, camera) {
      driving.step(dt, hour, village, walkers, buses ?? [], camera.position);
      fallen += snowing * dt * 0.0011;
      if (driving.clock() - logged > 60) {
        logged = driving.clock();
        log.push([logged, fallen]);
        if (log.length > 400) log.shift();
      }
      blinkAt += dt > 0 ? Math.min(0.1, dt) : 0;
      const lit = blinkAt % 0.8 < 0.42;
      for (const a of all) a.count = 0;
      const eye = camera.position;
      const far = (p: Pose): number => Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
      const dark = (U.lamps.value as number) > 0.05;
      const car = (p: Pose & { kind: number; paint: number }, d: number): boolean => {
        const fine = d < FINE && near[p.kind].count < 200;
        const mesh = fine ? near[p.kind] : plain[p.kind];
        if (mesh.count >= mesh.instanceMatrix.count) return false;
        const c = CAR_PAINT[p.paint];
        mesh.instanceColor!.setXYZ(mesh.count, c[0], c[1], c[2]);
        mesh.setMatrixAt(mesh.count++, m);
        return fine;
      };
      for (const c of driving.cars) {
        const d = far(c);
        if (c.hidden || d > LAST) continue;
        frame(c);
        const fine = car(c, d);
        const k = CAR_KINDS[c.kind];
        if (fine) wheel(k.axle / S, k.half / S - 0.1, k.wheel / S, c.spin, c.steer);
        if (d < 900) {
          const [x, y, z] = TAIL_LAMPS[c.kind];
          lights(HEAD_LAMPS[c.kind], TAIL_LAMPS[c.kind], 0.2, c.brake, U.lamps.value as number);
          if (c.blink && lit) {
            // (its right is at -x)
            add(signal, -c.blink * (x + 0.02), y - 0.18, z - 0.04, 0, 0, 0.2, 0.08, 0.05, AMBER);
            add(signal, -c.blink * (x + 0.02), y - 0.1, -z + 0.01, 0, 0, 0.16, 0.08, 0.05, AMBER);
          }
        }
        if (dark && d < 1200) add(beams, 0, 0.12, k.long / S, 0, 0, 2.6, 1, 11);
      }
      for (const b of driving.buses) {
        const d = far(b);
        if (d > LAST) continue;
        frame(b);
        bus.setMatrixAt(bus.count++, m);
        if (d < 500) wheel(BUS_KIND.axle / S, BUS_KIND.half / S - 0.12, BUS_KIND.wheel / S, b.spin, 0);
        const [x, y, z] = BUS_TAIL;
        lights(BUS_HEAD, BUS_TAIL, 0.27, b.brake, U.lamps.value as number);
        if (b.blink && lit) {
          add(signal, -b.blink * x, y + 0.24, z, 0, 0, 0.24, 0.12, 0.06, AMBER);
          add(signal, -b.blink * 1.12, 0.85, 5.43, 0, 0, 0.12, 0.2, 0.06, AMBER);
        }
        if (dark) add(beams, 0, 0.12, 5.5, 0, 0, 3, 1, 13);
      }
      for (const p of driving.parked()) {
        const d = far(p);
        if (d > LAST * 0.7) continue;
        frame(p);
        const fine = car(p, d);
        const k = CAR_KINDS[p.kind];
        if (fine) wheel(k.axle / S, k.half / S - 0.1, k.wheel / S, p.since, 0);
        const snow = d < 700 ? fallenSince(p.since) : 0;
        if (snow > 0.06) {
          const deep = 0.03 + snow * 0.17;
          SNOW_ON[p.kind].forEach(([z, hw, hl, y, slope], i) => {
            // (the box and the skis on a roof stick out of it)
            add(caps, 0, y, z, slope, 0, hw, i ? deep * 0.75 : deep, hl);
          });
        }
      }
      for (const a of all) {
        a.visible = a.count > 0;
        if (!a.count) continue;
        sendInstances(a);
      }
    },
  };
}
