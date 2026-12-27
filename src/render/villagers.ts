import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng';
import { World } from '../gen/terrain';
import { PERSON_SCALE, PersonPose, buildPerson } from './guests';
import { rgb } from './meshBuilder';

/**
 * The people who live in the village, about their own business in the lanes: from one house to
 * another, across to the church, home again. Most by day, a few in the evening, nobody at night,
 * fewer when the weather is foul. They are drawn, not simulated: they buy no passes and eat nowhere.
 */
export interface Villagers {
  group: THREE.Group;
  /** `dt` in seconds of game time; `foul` is how hard it is raining or snowing (0..1). */
  update(dt: number, hour: number, foul: number, camera: THREE.Camera): void;
}

const COATS = ['#5b4a3a', '#2f3e52', '#3f5140', '#6a2f33', '#4a4d55', '#7a6a4f', '#28323a', '#8a8f96', '#9a7b4f', '#40506a'].map(rgb);
const MAX = 24;
const POSES: PersonPose[] = ['town0', 'town1', 'town2'];

interface Villager {
  x: number;
  z: number;
  /** where they are going, and the house there (-1: the church) */
  tx: number;
  tz: number;
  to: number;
  /** the house they have just left, which is not in their way */
  from: number;
  heading: number;
  speed: number;
  /** seconds left indoors (out of sight), or standing about */
  indoors: number;
  standing: number;
  coat: number;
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

export function createVillagers(world: World, material: THREE.Material): Villagers | null {
  const houses = world.obstacles;
  if (houses.length < 4) return null;
  const centre = world.hamlet ?? world.village;
  const rnd = mulberry32(world.seed * 23 + 5);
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
  const folk: Villager[] = [];
  for (let i = 0; i < MAX; i++) {
    const h = Math.floor(rnd() * houses.length);
    folk.push({ x: houses[h].x, z: houses[h].z, tx: 0, tz: 0, to: h, from: h, heading: 0, speed: 1.05 + rnd() * 0.45, indoors: rnd() * 40, standing: 0, coat: Math.floor(rnd() * COATS.length) });
  }
  /** Send one out of the house they are in: to a house nearby, or across to the church. */
  const setOut = (v: Villager): void => {
    const home = houses[v.to >= 0 ? v.to : v.from];
    v.from = v.to >= 0 ? v.to : v.from;
    if (rnd() < 0.25) {
      // to the church square, to stand a while
      const a = rnd() * Math.PI * 2;
      v.to = -1;
      v.tx = centre.x + Math.cos(a) * (9 + rnd() * 10);
      v.tz = centre.z + Math.sin(a) * (9 + rnd() * 10);
    } else {
      // one of the nearer houses
      let pick = v.from;
      let best = Infinity;
      for (let k = 0; k < 5; k++) {
        const j = Math.floor(rnd() * houses.length);
        if (j === v.from) continue;
        const d = Math.hypot(houses[j].x - home.x, houses[j].z - home.z) * (0.6 + rnd() * 0.8);
        if (d < best) {
          best = d;
          pick = j;
        }
      }
      v.to = pick;
      v.tx = houses[pick].x;
      v.tz = houses[pick].z;
    }
    // out of the door on the side they are heading for
    const dx = v.tx - home.x;
    const dz = v.tz - home.z;
    const dl = Math.hypot(dx, dz) || 1;
    v.x = home.x + (dx / dl) * home.r * 0.8;
    v.z = home.z + (dz / dl) * home.r * 0.8;
    v.heading = Math.atan2(dx, dz);
    v.indoors = 0;
    v.standing = 0;
  };
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(PERSON_SCALE, PERSON_SCALE, PERSON_SCALE);
  let beat = 0;
  let last = performance.now();
  return {
    group,
    update(dt, hour, foul, camera) {
      const now = performance.now();
      beat += Math.min(0.1, (now - last) / 1000) * (dt > 0 ? 1 : 0);
      last = now;
      // nobody to draw from across the valley
      const far = Math.hypot(camera.position.x - centre.x, camera.position.z - centre.z) > 1500;
      const want = Math.round(MAX * about(hour) * (1 - 0.6 * Math.min(1, foul * 2)));
      let out = 0;
      for (const v of folk) if (v.indoors <= 0) out++;
      const step = Math.min(dt, 6);
      const counts = [0, 0, 0];
      folk.forEach((v, i) => {
        if (v.indoors > 0) {
          v.indoors -= step;
          if (v.indoors > 0) return;
          if (out >= want) {
            v.indoors = 30 + rnd() * 120;
            return;
          }
          out++;
          setOut(v);
        }
        let moving = false;
        if (v.standing > 0) {
          v.standing -= step;
          // time to go home from the square
          if (v.standing <= 0) {
            v.to = v.from;
            v.tx = houses[v.from].x;
            v.tz = houses[v.from].z;
            v.from = -1;
          }
        } else {
          const dx = v.tx - v.x;
          const dz = v.tz - v.z;
          const d = Math.hypot(dx, dz);
          const reach = v.to >= 0 ? houses[v.to].r * 0.8 : 1.5;
          if (d <= reach + 0.2) {
            if (v.to < 0) v.standing = 40 + rnd() * 200;
            else {
              // through the door; later, out again if there is still daylight for it
              v.indoors = out > want ? 600 + rnd() * 900 : 20 + rnd() * 160;
              out--;
              return;
            }
          } else {
            moving = true;
            const go = Math.min(d - reach, v.speed * step);
            v.x += (dx / d) * go;
            v.z += (dz / d) * go;
            // round the houses in between, not through them
            for (let j = 0; j < houses.length; j++) {
              if (j === v.to || j === v.from) continue;
              const o = houses[j];
              const ox = v.x - o.x;
              const oz = v.z - o.z;
              const od = Math.hypot(ox, oz);
              const keep = o.r * 0.82 + 0.8;
              if (od < keep && od > 0.01) {
                // out to the wall, and a step along it toward where they are going
                const side = ox * dz - oz * dx > 0 ? 1 : -1;
                v.x = o.x + (ox / od) * keep + (-oz / od) * side * go * 0.6;
                v.z = o.z + (oz / od) * keep + (ox / od) * side * go * 0.6;
              }
            }
            let turn = Math.atan2(dx, dz) - v.heading;
            if (turn > Math.PI) turn -= Math.PI * 2;
            else if (turn < -Math.PI) turn += Math.PI * 2;
            v.heading += turn * Math.min(1, step * 3);
          }
        }
        if (far) return;
        const slot = moving && dt > 0 ? ((beat * 1.9 + i * 0.37) % 1 < 0.5 ? 1 : 2) : 0;
        pos.set(v.x, world.heightAt(v.x, v.z) + 0.04, v.z);
        e.set(0, v.heading, 0, 'YXZ');
        q.setFromEuler(e);
        m.compose(pos, q, scl);
        const k = counts[slot]++;
        meshes[slot].setMatrixAt(k, m);
        const c = COATS[v.coat];
        meshes[slot].instanceColor!.setXYZ(k, c[0], c[1], c[2]);
      });
      meshes.forEach((mesh, s) => {
        mesh.count = counts[s];
        mesh.visible = counts[s] > 0;
        if (counts[s]) {
          mesh.instanceMatrix.needsUpdate = true;
          mesh.instanceColor!.needsUpdate = true;
        }
      });
    },
  };
}
