import * as THREE from 'three/webgpu';
import { sendInstances } from './tune';
import { mulberry32 } from '../core/rng';
import { HOUSE_SCALE, houseLocal } from '../gen/houses';
import { STEPS, doorOf, wayAlong } from '../gen/lanes';
import { World } from '../gen/terrain';
import { PERSON_SCALE, PersonPose, buildPerson } from './guests';
import { rgb } from './meshBuilder';

/**
 * The people who live in the village, about their own business: out of one front door, along the
 * lanes, and in at another; across to the church; or to the square, to stand a while and talk. Most
 * by day, a few in the evening, nobody at night, fewer when the weather is foul. They are drawn, not
 * simulated: they buy no passes and eat nowhere. They keep to the lanes, so nothing is ever in their
 * way: a way the resort has built over is not taken, and whoever is on it is let go home unseen.
 */
export interface Villagers {
  group: THREE.Group;
  /** `dt` in seconds of game time; `foul` is how hard it is raining or snowing (0..1); `taken` says whether the resort has built on a place. */
  update(dt: number, hour: number, foul: number, camera: THREE.Camera, taken: (x: number, z: number, r: number) => boolean): void;
  /** where each of them is, for the checks */
  readonly folk: readonly Villager[];
}

const COATS = ['#5b4a3a', '#2f3e52', '#3f5140', '#6a2f33', '#4a4d55', '#7a6a4f', '#28323a', '#8a8f96', '#9a7b4f', '#40506a'].map(rgb);
const MAX = 24;
const POSES: PersonPose[] = ['townStand', 'town'];

export interface Villager {
  x: number;
  y: number;
  z: number;
  /** the house they are in or came from, and the one they are going to (-1: the square) */
  home: number;
  to: number;
  /** the way there, as x,z pairs, and how far along it they are: the point they are walking to */
  way: number[];
  next: number;
  heading: number;
  speed: number;
  /** how far to the right of the lane's middle they keep, m */
  keep: number;
  /** seconds left indoors (out of sight), or standing about */
  indoors: number;
  standing: number;
  coat: number;
  /** and how light it is of its kind: nobody's is quite another's */
  shade: number;
}

/** How many of them are about at an hour of the day, as a share of all. */
function about(hour: number): number {
  if (hour < 6 || hour >= 22.5) return 0;
  if (hour < 8) return 0.15 + ((hour - 6) / 2) * 0.55;
  if (hour < 12) return 1;
  if (hour < 14) return 0.65;
  if (hour < 19) return 1;
  return Math.max(0.1, 1 - (hour - 19) / 3.2);
}

/** Their comings and goings, without the picture. */
export function createFolk(world: World) {
  const L = world.lanes;
  if (!L) return null;
  const houses = world.houses.filter((h) => L.doors[h.id] >= 0);
  if (houses.length < 3) return null;
  const rnd = mulberry32(world.seed * 23 + 5);
  const folk: Villager[] = [];
  const S = HOUSE_SCALE;
  const nx = (n: number): number => L.nodes[n * 2];
  const nz = (n: number): number => L.nodes[n * 2 + 1];
  const church = houses.findIndex((h) => h.role === 'church');
  for (let i = 0; i < MAX; i++) {
    const h = Math.floor(rnd() * houses.length);
    folk.push({ x: houses[h].x, y: 0, z: houses[h].z, home: h, to: h, way: [], next: 0, heading: 0, speed: 1.05 + rnd() * 0.45, keep: 0.3 + rnd() * 0.6, indoors: rnd() * 40, standing: 0, coat: Math.floor(rnd() * COATS.length), shade: 0.9 + rnd() * 0.2 });
  }
  /** the places the resort has built over */
  const barred = new Uint8Array(L.joined.length);
  let look = 0;
  /** the line of a way through these places: kept to the right of the lane, and drawn in to the doors at its ends */
  const line = (nodes: number[], keep: number): number[] => {
    const out: number[] = [];
    nodes.forEach((n, i) => {
      const a = nodes[Math.max(0, i - 1)];
      const b = nodes[Math.min(nodes.length - 1, i + 1)];
      const dx = nx(b) - nx(a);
      const dz = nz(b) - nz(a);
      const l = Math.hypot(dx, dz) || 1;
      const k = i === 0 || i === nodes.length - 1 ? 0 : keep;
      out.push(nx(n) - (dz / l) * k, nz(n) + (dx / l) * k);
    });
    return out;
  };
  const door = (h: number): [number, number] => {
    const [lx, lz] = doorOf(houses[h]);
    return houseLocal(houses[h], lx, lz + 0.25);
  };
  const stand = (v: Villager): boolean => {
    if (!L.square || L.ring.length < 3) return false;
    const spot = L.ring[Math.floor(rnd() * L.ring.length)];
    const nodes = wayAlong(L, L.doors[houses[v.home].id], spot, barred);
    if (!nodes) return false;
    v.to = -1;
    v.way = [...door(v.home), ...line(nodes, v.keep)];
    // (a step or two off the ring, each to a place of their own)
    const e = v.way.length;
    v.way[e - 2] += (rnd() - 0.5) * 2.4;
    v.way[e - 1] += (rnd() - 0.5) * 2.4;
    return true;
  };
  /** Send one out of the house they are in: to a house not too far off, to the church, or to the square. */
  const setOut = (v: Villager): boolean => {
    const at = houses[v.home];
    if (rnd() < 0.3 && stand(v)) return true;
    let to = v.home;
    if (rnd() < 0.12 && church >= 0 && church !== v.home) to = church;
    else {
      let best = Infinity;
      for (let k = 0; k < 5; k++) {
        const j = Math.floor(rnd() * houses.length);
        const d = Math.hypot(houses[j].x - at.x, houses[j].z - at.z) * (0.6 + rnd() * 0.8);
        if (j !== v.home && d < best) {
          best = d;
          to = j;
        }
      }
    }
    if (to === v.home) return false;
    const nodes = wayAlong(L, L.doors[at.id], L.doors[houses[to].id], barred);
    if (!nodes) return false;
    v.to = to;
    v.way = [...door(v.home), ...line(nodes, v.keep), ...door(to)];
    return true;
  };
  const begin = (v: Villager): void => {
    v.x = v.way[0];
    v.z = v.way[1];
    v.next = 1;
    v.heading = Math.atan2(v.way[2] - v.x, v.way[3] - v.z);
    v.indoors = 0;
    v.standing = 0;
  };
  /** how high they stand: on the ground, or on the steps before a door */
  const height = (v: Villager): number => {
    let y = world.heightAt(v.x, v.z);
    for (const j of [v.home, v.to]) {
      if (j < 0) continue;
      const h = houses[j];
      if (h.role === 'church' || Math.hypot(h.x - v.x, h.z - v.z) > h.r + 4) continue;
      const [lx, lz] = doorOf(h);
      const c = Math.cos(h.rot);
      const s = Math.sin(h.rot);
      const u = ((v.x - h.x) * c - (v.z - h.z) * s) / S - lx;
      const w = ((v.x - h.x) * s + (v.z - h.z) * c) / S - lz;
      if (Math.abs(u) > 1.4 || w > STEPS + 0.25 || w < -0.5) continue;
      y = Math.max(y, h.y + (w < 1.1 ? 0.72 : 0.36) * S);
    }
    return y;
  };
  return {
    folk,
    step(dt: number, hour: number, foul: number, taken: (x: number, z: number, r: number) => boolean): void {
      look -= dt > 0 ? 1 : 0;
      if (look <= 0) {
        look = 90;
        for (let n = 0; n < barred.length; n++) barred[n] = taken(nx(n), nz(n), 0.4) ? 1 : 0;
      }
      const want = Math.round(MAX * about(hour) * (1 - 0.6 * Math.min(1, foul * 2)));
      let out = 0;
      for (const v of folk) if (v.indoors <= 0) out++;
      const step = Math.min(dt, 6);
      for (const v of folk) {
        if (v.indoors > 0) {
          v.indoors -= step;
          if (v.indoors > 0) continue;
          if (out >= want || !setOut(v)) {
            v.indoors = 30 + rnd() * 120;
            continue;
          }
          out++;
          begin(v);
        }
        if (v.standing > 0) {
          v.standing -= step;
          if (v.standing > 0) continue;
          // home from the square, the way they came
          const back: number[] = [];
          for (let i = v.way.length - 2; i >= 0; i -= 2) back.push(v.way[i], v.way[i + 1]);
          v.way = back;
          v.to = v.home;
          v.next = 1;
          v.standing = 0;
        }
        let go = v.speed * step;
        while (go > 0 && v.next * 2 < v.way.length) {
          const dx = v.way[v.next * 2] - v.x;
          const dz = v.way[v.next * 2 + 1] - v.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.05) {
            let turn = Math.atan2(dx, dz) - v.heading;
            if (turn > Math.PI) turn -= Math.PI * 2;
            else if (turn < -Math.PI) turn += Math.PI * 2;
            v.heading += turn * Math.min(1, step * 5);
          }
          if (d > go) {
            v.x += (dx / d) * go;
            v.z += (dz / d) * go;
            go = 0;
          } else {
            v.x += dx;
            v.z += dz;
            go -= d;
            v.next++;
          }
        }
        v.y = height(v);
        const built = v.next * 2 < v.way.length && taken(v.x, v.z, 0);
        if (v.next * 2 < v.way.length && !built) continue;
        if (v.to < 0 && !built) {
          v.standing = 40 + rnd() * 200;
          // (turned to the middle, where the others are)
          v.heading = Math.atan2(L.square!.x - v.x, L.square!.z - v.z) + (rnd() - 0.5);
        } else {
          // through the door; later, out again if there is still daylight for it
          if (v.to >= 0) v.home = v.to;
          v.indoors = out > want ? 600 + rnd() * 900 : 20 + rnd() * 160;
          out--;
        }
      }
    },
  };
}

export function createVillagers(world: World, material: THREE.Material): Villagers | null {
  const life = createFolk(world);
  if (!life) return null;
  const { folk } = life;
  const centre = world.hamlet ?? world.village;
  const group = new THREE.Group();
  const meshes = POSES.map((pose) => {
    const mesh = new THREE.InstancedMesh(buildPerson(pose), material, MAX);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3).fill(1), 3);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  });
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(PERSON_SCALE, PERSON_SCALE, PERSON_SCALE);
  return {
    group,
    folk,
    update(dt, hour, foul, camera, taken) {
      life.step(dt, hour, foul, taken);
      // nobody to draw from across the valley
      const far = Math.hypot(camera.position.x - centre.x, camera.position.z - centre.z) > 1500;
      const counts = [0, 0];
      for (const v of folk) {
        if (far || v.indoors > 0) continue;
        const slot = v.standing <= 0 ? 1 : 0;
        pos.set(v.x, v.y + 0.04, v.z);
        e.set(0, v.heading, 0, 'YXZ');
        q.setFromEuler(e);
        m.compose(pos, q, scl);
        const k = counts[slot]++;
        meshes[slot].setMatrixAt(k, m);
        const c = COATS[v.coat];
        meshes[slot].instanceColor!.setXYZ(k, c[0] * v.shade, c[1] * v.shade, c[2]);
      }
      meshes.forEach((mesh, s) => {
        mesh.count = counts[s];
        mesh.visible = counts[s] > 0;
        if (counts[s]) {
          sendInstances(mesh);
        }
      });
    },
  };
}
