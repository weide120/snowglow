import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng';
import { World } from '../gen/terrain';
import { BUS_MOST, ROAD_HALF } from '../sim/resort';
import { BUILDING_SCALE } from './buildings';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';

/**
 * Life on the valley road. Cars drive up in the morning and away at dusk, with a trickle of
 * through traffic in between; where the village stands in the valley, cars are left along the
 * road below the houses, as many as there are day visitors on the mountain. Nothing here is
 * simulated: it is drawn from the hour and from how full the parking is.
 */
export interface Traffic {
  group: THREE.Group;
  /**
   * `dt` seconds of game time; `full` is the share of the parking taken just now (0..1);
   * `busy` scales the traffic with the size of the resort (visitors expected today / 1000).
   */
  update(dt: number, hour: number, full: number, busy: number, buses?: readonly { s: number; dir: number; dwell: number }[]): void;
}

const PAINT = ['#b3382e', '#2f5d8a', '#d9d9d4', '#3a3d42', '#8a8f96', '#2f6b4f', '#c9a23a', '#f0efe9'].map(rgb);
const GLASS = rgb('#1c2530');
const TYRE = rgb('#17191c');

/** One car, nose toward +z. `kind` 1 is an estate with a roof box, 2 a small bus. */
function addCar(b: MeshBuilder, paint: RGB, kind: number, lights: boolean): void {
  const long = kind === 2 ? 3.1 : 2.15;
  const w = kind === 2 ? 1.0 : 0.88;
  const tall = kind === 2 ? 0.85 : kind === 1 ? 0.2 : 0;
  b.surf = SURF.paint;
  b.box([-w, 0.3, -long], [w, 0.95 + tall * 0.4, long], paint, scaleRgb(paint, 1.06), 0.25);
  b.surf = SURF.glass;
  const back = kind === 2 ? 0.95 : kind === 1 ? 0.92 : 0.62;
  b.box([-w * 0.93, 0.95 + tall * 0.4, -long * back], [w * 0.93, 1.5 + tall, long * 0.42], GLASS, paint, 0.8);
  // wheels
  b.surf = SURF.plain;
  for (const x of [-w - 0.02, w - 0.2]) for (const z of [-long * 0.62, long * 0.62]) b.box([x, 0.02, z - 0.36], [x + 0.22, 0.62, z + 0.36], TYRE);
  if (kind === 1) {
    // skis go in the box on the roof
    b.surf = SURF.paint;
    b.box([-0.42, 1.72, -1.3], [0.42, 2.0, 1.0], rgb('#23272c'), rgb('#2c3138'), 0.6);
  }
  b.surf = SURF.plain;
  b.forceGlow = lights ? 1 : 0;
  for (const x of [-w * 0.68, w * 0.68]) {
    b.box([x - 0.17, 0.62, long - 0.02], [x + 0.17, 0.82, long + 0.05], rgb('#fff3d6'));
    b.box([x - 0.17, 0.66, -long - 0.05], [x + 0.17, 0.84, -long + 0.02], rgb('#d2261c'));
  }
  b.forceGlow = null;
}

/** The ski bus, nose toward +z: a long yellow coach with a white roof and a rack of skis on its tail. */
function addBus(b: MeshBuilder): void {
  const long = 5.4;
  const w = 1.22;
  const body = rgb('#e0a81c');
  const roof = rgb('#f2f0e8');
  b.surf = SURF.paint;
  b.box([-w, 0.42, -long], [w, 1.5, long], body, scaleRgb(body, 1.05), 0.2);
  b.box([-w, 2.55, -long], [w, 2.95, long * 0.96], roof, roof, 0.3);
  b.box([-w * 1.01, 0.42, -long * 0.2], [w * 1.01, 0.62, long * 0.55], rgb('#2a2d33'));
  b.surf = SURF.glass;
  b.box([-w * 0.99, 1.5, -long * 0.97], [w * 0.99, 2.55, long * 0.99], GLASS, body, 0.85);
  // pillars between the windows
  b.surf = SURF.paint;
  for (let z = -long * 0.78; z < long * 0.9; z += long * 0.33) for (const x of [-w, w]) b.box([x - 0.03, 1.5, z - 0.09], [x + 0.03, 2.55, z + 0.09], body);
  // the door, and the line's board over the windscreen
  b.box([w - 0.02, 0.5, long * 0.56], [w + 0.03, 2.4, long * 0.86], rgb('#c58f12'));
  b.box([-w * 0.7, 2.56, long * 0.9], [w * 0.7, 2.9, long * 1.0], rgb('#20242a'));
  b.surf = SURF.plain;
  for (const x of [-w - 0.03, w - 0.22]) for (const z of [-long * 0.6, long * 0.62]) b.box([x, 0.02, z - 0.5], [x + 0.25, 0.92, z + 0.5], TYRE);
  // skis stood in the rack on the tail
  const SKIS = ['#d8402f', '#2f6fb5', '#f2f0e8', '#35a06a', '#e0a81c', '#8a4fb0'].map(rgb);
  for (let k = 0; k < 6; k++) b.box([-w * 0.8 + k * 0.38, 0.8, -long - 0.22], [-w * 0.8 + k * 0.38 + 0.12, 2.5, -long - 0.06], SKIS[k]);
  b.box([-w * 0.9, 1.2, -long - 0.26], [w * 0.9, 1.3, -long - 0.02], rgb('#2a2d33'));
  b.forceGlow = 1;
  for (const x of [-w * 0.7, w * 0.7]) {
    b.box([x - 0.2, 0.72, long - 0.02], [x + 0.2, 0.96, long + 0.05], rgb('#fff3d6'));
    b.box([x - 0.2, 0.76, -long - 0.05], [x + 0.2, 0.98, -long + 0.02], rgb('#d2261c'));
  }
  b.forceGlow = null;
}

interface Car {
  mesh: THREE.Mesh;
  /** metres along the road, the way it is heading (+1 or -1), where it stops */
  s: number;
  dir: number;
  to: number;
  speed: number;
  on: boolean;
}

export function createTraffic(world: World, material: THREE.Material): Traffic | null {
  const r = world.road;
  const n = r.length / 2;
  if (n < 40) return null;
  const group = new THREE.Group();
  // how far along the road each of its points lies
  const at = new Float32Array(n);
  for (let i = 1; i < n; i++) at[i] = at[i - 1] + Math.hypot(r[i * 2] - r[i * 2 - 2], r[i * 2 + 1] - r[i * 2 - 1]);
  const total = at[n - 1];
  /** A place on the road `s` metres along it, `side` metres to the right of the way of travel `dir`. */
  const place = (s: number, side: number, dir: number, out: { x: number; y: number; z: number; yaw: number; pitch: number }): void => {
    const c = Math.max(0, Math.min(total - 0.01, s));
    let i = Math.min(n - 2, Math.floor((c / total) * (n - 1)));
    while (i > 0 && at[i] > c) i--;
    while (i < n - 2 && at[i + 1] < c) i++;
    const f = (c - at[i]) / Math.max(0.01, at[i + 1] - at[i]);
    const tx = (r[i * 2 + 2] - r[i * 2]) * dir;
    const tz = (r[i * 2 + 3] - r[i * 2 + 1]) * dir;
    const tl = Math.hypot(tx, tz) || 1;
    const x = r[i * 2] + (r[i * 2 + 2] - r[i * 2]) * f - (tz / tl) * side;
    const z = r[i * 2 + 1] + (r[i * 2 + 3] - r[i * 2 + 1]) * f + (tx / tl) * side;
    out.x = x;
    out.z = z;
    out.y = world.heightAt(x, z) + 0.34;
    out.yaw = Math.atan2(tx, tz);
    const ahead = world.heightAt(x + (tx / tl) * 4, z + (tz / tl) * 4);
    const behind = world.heightAt(x - (tx / tl) * 4, z - (tz / tl) * 4);
    out.pitch = -Math.atan2(ahead - behind, 8);
  };
  // where people get out: the stretch of road nearest the village (or, where the village is up on
  // the mountain, nearest the meadow where the car park stands)
  let stop = 0;
  let nd = Infinity;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(r[i * 2] - world.village.x, r[i * 2 + 1] - world.village.z);
    if (d < nd) {
      nd = d;
      stop = at[i];
    }
  }

  // the cars on the move: a handful of models, each with its lamps lit (they glow only when it is dark)
  const rnd = mulberry32(world.seed * 19 + 77);
  const geos: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 8; k++) {
    const b = new MeshBuilder();
    addCar(b, PAINT[k % PAINT.length], k === 5 ? 2 : k % 3 === 1 ? 1 : 0, true);
    geos.push(b.build());
  }
  const cars: Car[] = [];
  for (let k = 0; k < 14; k++) {
    const mesh = new THREE.Mesh(geos[k % geos.length], material);
    mesh.scale.setScalar(BUILDING_SCALE);
    mesh.rotation.order = 'YXZ';
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);
    cars.push({ mesh, s: 0, dir: 1, to: 0, speed: 13, on: false });
  }

  // the ski buses: drawn where the simulation has them
  const busGeo = (() => {
    const b = new MeshBuilder();
    addBus(b);
    return b.build();
  })();
  const busMeshes: THREE.Mesh[] = [];
  for (let k = 0; k < BUS_MOST; k++) {
    const mesh = new THREE.Mesh(busGeo, material);
    mesh.scale.setScalar(BUILDING_SCALE);
    mesh.rotation.order = 'YXZ';
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);
    busMeshes.push(mesh);
  }
  /** how far each has pulled in to the side, eased so that it does not jump at a stop */
  const pulled: number[] = new Array(BUS_MOST).fill(0);

  // the cars left along the road below the village: built again only when their number changes
  const slots: { s: number; side: number; paint: number; kind: number }[] = [];
  if (world.arrival === 'village') {
    for (let d = 14; d < 230; d += 6.9) {
      for (const way of [-1, 1]) {
        const s = stop + way * d;
        if (s < 20 || s > total - 20) continue;
        for (const side of [-1, 1]) slots.push({ s: s + (rnd() - 0.5) * 0.8, side: side * (ROAD_HALF + 2.4), paint: Math.floor(rnd() * PAINT.length), kind: rnd() < 0.3 ? 1 : rnd() < 0.06 ? 2 : 0 });
      }
    }
  }
  let parked: THREE.Mesh | null = null;
  let parkedN = -1;
  const P = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const park = (count: number): void => {
    if (count === parkedN) return;
    parkedN = count;
    if (parked) {
      group.remove(parked);
      parked.geometry.dispose();
      parked = null;
    }
    if (count <= 0) return;
    const b = new MeshBuilder();
    for (let k = 0; k < count; k++) {
      const sl = slots[k];
      // nose in the way of travel on its own side of the road
      place(sl.s, Math.abs(sl.side), sl.side > 0 ? 1 : -1, P);
      b.push(new THREE.Matrix4().makeTranslation(P.x, P.y - 0.25, P.z).multiply(new THREE.Matrix4().makeRotationY(P.yaw)).multiply(new THREE.Matrix4().makeScale(BUILDING_SCALE, BUILDING_SCALE, BUILDING_SCALE)));
      addCar(b, PAINT[sl.paint], sl.kind, false);
      b.pop();
    }
    parked = new THREE.Mesh(b.build(), material);
    parked.castShadow = true;
    parked.receiveShadow = true;
    parked.frustumCulled = false;
    group.add(parked);
  };

  let due = 2;
  /** How many cars an hour of the day sends up the road and away from it, as shares of a full flow. */
  const flow = (hour: number): { inn: number; out: number; through: number } => {
    const bell = (c: number, w: number) => Math.max(0, 1 - Math.abs(hour - c) / w);
    return { inn: bell(9, 2.2), out: bell(16.8, 2.4), through: hour > 5.5 && hour < 22 ? 0.12 : 0.02 };
  };
  return {
    group,
    update(dt, hour, full, busy, buses) {
      busMeshes.forEach((mesh, k) => {
        const bus = buses?.[k];
        mesh.visible = !!bus;
        if (!bus) return;
        // at a stop it stands in at the side of the road
        pulled[k] += ((bus.dwell > 0 ? 1 : 0) - pulled[k]) * Math.min(1, dt * 1.2 + 0.02);
        place(bus.s, 2.3 + pulled[k] * 2.6, bus.dir, P);
        mesh.position.set(P.x, P.y - 0.2, P.z);
        mesh.rotation.set(P.pitch, P.yaw, 0);
      });
      // parked along the road: all the slots when the village's parking is full
      park(slots.length ? Math.min(slots.length, Math.round((slots.length * Math.max(0, Math.min(1, full))) / 2) * 2) : 0);
      const step = Math.min(dt, 1.5);
      for (const c of cars) {
        if (!c.on) continue;
        c.s += c.dir * c.speed * step;
        if ((c.dir > 0 && c.s >= c.to) || (c.dir < 0 && c.s <= c.to)) {
          c.on = false;
          c.mesh.visible = false;
          continue;
        }
        // (on the right of the road)
        place(c.s, 2.05, c.dir, P);
        c.mesh.position.set(P.x, P.y, P.z);
        c.mesh.rotation.set(P.pitch, P.yaw, 0);
      }
      due -= step;
      if (due > 0) return;
      const f = flow(hour);
      const scale = Math.max(0.35, Math.min(2.2, busy));
      const rate = (f.inn + f.out) * scale + f.through;
      // the busier, the sooner the next one
      due = (5 + rnd() * 8) / Math.max(0.05, rate);
      const c = cars.find((x) => !x.on);
      if (!c || rate <= 0) return;
      const pick = rnd() * rate;
      const end = rnd() < stop / total ? 0 : total;
      if (pick < f.inn * scale) {
        // up the valley to the village (or the car park), from whichever end of the road
        c.s = end;
        c.to = stop + (end === 0 ? -1 : 1) * (10 + rnd() * 120);
        c.dir = end === 0 ? 1 : -1;
      } else if (pick < (f.inn + f.out) * scale) {
        c.s = stop + (end === 0 ? -1 : 1) * (10 + rnd() * 120);
        c.to = end;
        c.dir = end === 0 ? -1 : 1;
      } else {
        c.s = end;
        c.to = total - end;
        c.dir = end === 0 ? 1 : -1;
      }
      if (Math.abs(c.to - c.s) < 60) return;
      c.speed = 11 + rnd() * 5;
      c.on = true;
      c.mesh.visible = true;
      place(c.s, 2.05, c.dir, P);
      c.mesh.position.set(P.x, P.y, P.z);
      c.mesh.rotation.set(P.pitch, P.yaw, 0);
    },
  };
}
