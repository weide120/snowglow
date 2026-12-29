import * as THREE from 'three/webgpu';
import { sendInstances } from './tune';
import { Fn, attribute, positionLocal, sin, smoothstep, time, vec3 } from 'three/tsl';
import { mulberry32 } from '../core/rng';
import { roadwayOf } from '../gen/roadway';
import { Scatter } from '../gen/scatter';
import { World } from '../gen/terrain';
import { CHAMOIS_JOINTS, COW_JOINTS, Joints, buildChamois, buildCow, buildEagle, createBeastMaterial } from './beasts';
import { CHAMOIS, COW, Herd, Someone, createHerds, makeHerd, openGround } from './herds';
import { applyWorldLighting } from './lighting';
import { N } from './shared';
import { createPrints } from './tracks';

const CHAMOIS_SCALE = 1.5;
const COW_SCALE = 1.5;
/** Nobody can make out an animal from further off than this, m. */
const SEEN = 1500;

export interface Animals {
  group: THREE.Group;
  herds: { x: number; z: number }[];
  /** where the cows graze in summer */
  pastures: { x: number; z: number }[];
  /** what the chamois and the cows are doing, for the checks */
  wild: ReturnType<typeof createHerds>;
  cattle: ReturnType<typeof createHerds>;
  /** the pistes rested for the summer: a few cows are put out on each, at these places */
  setRested(spots: { x: number; z: number }[]): void;
  /** what stands on the ground: nobody grazes there */
  setBuilt(list: { x: number; z: number; r: number }[]): void;
  /** `summer` brings the cows up to the pastures; `people` are those out of doors, `falling` metres of new snow since the last time */
  update(dt: number, summer: boolean, hour: number, people: Someone[], falling: number, eye: THREE.Vector3): void;
}

export function createAnimals(world: World, scatter: Scatter): Animals {
  const rnd = mulberry32(world.seed * 211 + 5);
  const half = world.size / 2;
  const group = new THREE.Group();
  const aColor: N = attribute('aColor', 'vec3');
  const aData: N = attribute('aData', 'vec2');

  let built: { x: number; z: number; r: number }[] = [];
  const road = roadwayOf(world);
  // (coarse: the road's points are a few metres apart)
  const byRoad = new Set<number>();
  if (road) for (let i = 0; i < road.n; i++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) byRoad.add((Math.floor(road.r[i * 2] / 14) + a) * 4096 + Math.floor(road.r[i * 2 + 1] / 14) + b);
  const taken = (x: number, z: number): boolean => {
    if (byRoad.has(Math.floor(x / 14) * 4096 + Math.floor(z / 14))) return true;
    for (const b of built) if (Math.abs(b.x - x) < b.r + 4 && Math.abs(b.z - z) < b.r + 4) return true;
    for (const h of world.houses) if (Math.abs(h.x - x) < h.r + 4 && Math.abs(h.z - z) < h.r + 4) return true;
    return world.heightAt(x, z) < world.lake.level + 1.5 && Math.hypot((x - world.lake.x) / (world.lake.rx + 40), (z - world.lake.z) / (world.lake.rz + 40)) < 1.15;
  };
  const wildGround = openGround(world, scatter, taken, 0.85);
  const cowGround = openGround(world, scatter, taken, 0.42);
  const runGround = openGround(world, scatter, taken, 0.7, true);
  // herds stand on open ground near the treeline, away from the runs
  const herds: { x: number; z: number }[] = [];
  let tries = 0;
  while (herds.length < 5 && tries++ < 3000) {
    const x = (rnd() - 0.5) * (world.size - 900);
    const z = (rnd() - 0.5) * (world.size - 900);
    const k = Math.round((z + half) / world.cell) * world.grid + Math.round((x + half) / world.cell);
    const y = world.heightAt(x, z);
    const tl = scatter.treelineAt(x, z);
    if (y < tl - 330 || y > tl + 160) continue;
    if (scatter.forestDensity[k] > 0.15 || world.pisteCover[k] > 0 || world.slopeAt(x, z) > 0.5) continue;
    if (herds.some((h) => Math.hypot(h.x - x, h.z - z) < 500)) continue;
    herds.push({ x, z });
  }
  const wild = createHerds(world, CHAMOIS, wildGround, world.seed * 31 + 7);
  wild.set(herds.map((h) => makeHerd(h.x, h.z, 5 + Math.floor(rnd() * 5), 13, CHAMOIS, wildGround.free, rnd)));

  // cows on the valley pastures in summer: open, gentle ground a walk from the village
  const pastures: { x: number; z: number }[] = [];
  tries = 0;
  while (pastures.length < 4 && tries++ < 4000) {
    const a = rnd() * Math.PI * 2;
    const d = world.village.r + 130 + rnd() * 900;
    const x = world.village.x + Math.cos(a) * d;
    const z = world.village.z + Math.sin(a) * d;
    if (Math.abs(x) > half - 300 || Math.abs(z) > half - 300) continue;
    const k = Math.round((z + half) / world.cell) * world.grid + Math.round((x + half) / world.cell);
    const y = world.heightAt(x, z);
    if (y > world.village.y + 330 || y < world.lake.level + 3) continue;
    if (scatter.forestDensity[k] > 0.08 || world.pisteCover[k] > 0 || world.slopeAt(x, z) > 0.24) continue;
    if (pastures.some((h) => Math.hypot(h.x - x, h.z - z) < 260)) continue;
    pastures.push({ x, z });
  }
  // (they are the farmers' and stay on their own ground, whoever comes by)
  const cattle = createHerds(world, COW, cowGround, world.seed * 17 + 3);
  cattle.set(pastures.map((h) => makeHerd(h.x, h.z, 7 + Math.floor(rnd() * 5), 24, COW, cowGround.free, rnd)));
  // and on the pistes the owner rests for the summer: the farmer's cattle graze them
  const REST_CAP = 72;
  const guests = createHerds(world, COW, runGround, world.seed * 13 + 1);
  let restKey = '';
  const setRested = (spots: { x: number; z: number }[]): void => {
    const k = spots.map((p0) => `${Math.round(p0.x)},${Math.round(p0.z)}`).join(';');
    if (k === restKey) return;
    restKey = k;
    guests.set(spots.slice(0, REST_CAP / 3).map((h) => makeHerd(h.x, h.z, 3, 13, COW, runGround.free, rnd)));
  };

  const stock = (geo: THREE.BufferGeometry, joints: Joints, cap: number) => {
    const mesh = new THREE.InstancedMesh(geo, createBeastMaterial(joints), cap);
    const move = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    move.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aMove', move);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return { mesh, move, cap };
  };
  const wildMesh = stock(buildChamois(), CHAMOIS_JOINTS, 64);
  const cowMesh = stock(buildCow(), COW_JOINTS, 130);
  // (hooves: small and near each other)
  const prints = createPrints({ max: 1400, wide: 0.62, long: 1, slim: 1.35, foot: 0.115, dark: 0.42 });
  group.add(prints.mesh);

  // eagles ride circles over the valley; wings flex gently
  const eagleMat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  eagleMat.colorNode = aColor;
  eagleMat.positionNode = Fn(() => {
    // it soars; now and then a few beats, the tips behind the shoulders
    const beats: N = smoothstep(0.72, 0.9, sin(time.mul(0.42)));
    const flap: N = sin(time.mul(5.2).sub(aData.x.mul(1.1))).mul(beats).mul(0.55);
    return positionLocal.add(vec3(0, aData.x.mul(aData.x).mul(flap.add(0.26)), 0));
  })();
  applyWorldLighting(eagleMat);
  const eagleGeo = buildEagle();
  const eagles: { mesh: THREE.Mesh; cx: number; cz: number; r: number; h: number; a: number; w: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const mesh = new THREE.Mesh(eagleGeo, eagleMat);
    mesh.scale.setScalar(4.5);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    // over the mountain side behind the village
    const ea = (rnd() - 0.5) * 1800;
    const eb = 300 + rnd() * 1500;
    const cx = world.village.x - world.uphill.z * ea + world.uphill.x * eb;
    const cz = world.village.z + world.uphill.x * ea + world.uphill.z * eb;
    eagles.push({ mesh, cx, cz, r: 160 + rnd() * 220, h: world.heightAt(cx, cz) + 170 + rnd() * 160, a: rnd() * 6.28, w: (0.05 + rnd() * 0.04) * (rnd() < 0.5 ? 1 : -1) });
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const show = (to: ReturnType<typeof stock>, lists: Herd[][], j: Joints, size: number, eye: THREE.Vector3 | null): void => {
    let n = 0;
    s.setScalar(size);
    for (const list of lists) for (const h of list) {
      if (eye && Math.hypot(h.x - eye.x, h.z - eye.z) > SEEN + 100) continue;
      for (const b of h.beasts) {
        if (n >= to.cap) break;
        const sx = Math.sin(b.yaw);
        const cz = Math.cos(b.yaw);
        // on the slope as it lies: along the body in full, across it a little
        const along = (world.heightAt(b.x + sx * 0.9, b.z + cz * 0.9) - world.heightAt(b.x - sx * 0.9, b.z - cz * 0.9)) / 1.8;
        const across = (world.heightAt(b.x + cz * 0.5, b.z - sx * 0.5) - world.heightAt(b.x - cz * 0.5, b.z + sx * 0.5)) / 1.0;
        const lean = 0.2 + b.lie * 0.7;
        const legs = j.poll[0] * 0.56;
        const len = (4 * (j.swing[0] + (j.swing[1] - j.swing[0]) * b.run) * legs * size) * (1 + b.run * 0.35);
        const phase = (b.gone / len) * Math.PI * 2;
        const walk = j.cow ? COW.walk : CHAMOIS.walk;
        // (in the air between one push and the next)
        const hop = b.run * Math.max(0, Math.sin(phase + 2.4)) * 0.22 * size;
        const y = world.heightAt(b.x, b.z) + hop - b.lie * legs * size * 0.74 - Math.abs(across) * (1 - lean) * 0.14 * size;
        p.set(b.x, y, b.z);
        e.set(-Math.atan(along) * 0.92, b.yaw, Math.atan(across) * lean, 'YXZ');
        q.setFromEuler(e);
        m.compose(p, q, s);
        to.mesh.setMatrixAt(n, m);
        const stride = Math.min(1, b.v / (walk * 0.7));
        const herdOf = Math.floor(b.own * 97) % 10;
        to.move.setXYZW(n, phase, b.lie > 0.02 ? -b.lie : stride, b.head, j.cow ? (herdOf < 5 ? 0 : herdOf < 8 ? 1 : 2) * 10 + b.own * 9.9 : b.run);
        n++;
      }
    }
    to.mesh.count = n;
    to.mesh.visible = n > 0;
    if (!n) return;
    sendInstances(to.mesh);
    to.move.needsUpdate = true;
  };
  const track = (): void => {
    for (const h of wild.herds) for (const b of h.beasts) {
      const every = b.run > 0.5 ? 2.1 : 1.05;
      if (b.print < every) continue;
      b.print = 0;
      prints.lay(world, b.x, b.z, b.yaw);
    }
  };
  const update: Animals['update'] = (dt, summer, hour, people, falling, eye) => {
    prints.fallen.value += falling;
    prints.mesh.visible = !summer;
    // (in small steps, however long a picture took)
    for (let t = Math.min(dt, 1.2); t > 0; t -= 0.06) {
      const d = Math.min(0.06, t);
      wild.step(d, hour, people);
      if (summer) {
        cattle.step(d, hour, people);
        guests.step(d, hour, people);
      }
    }
    if (!summer) track();
    prints.send();
    show(wildMesh, [wild.herds], CHAMOIS_JOINTS, CHAMOIS_SCALE, eye);
    show(cowMesh, summer ? [cattle.herds, guests.herds] : [], COW_JOINTS, COW_SCALE, eye);
    for (const g of eagles) {
      g.a += g.w * dt;
      g.mesh.position.set(g.cx + Math.cos(g.a) * g.r, g.h + Math.sin(g.a * 0.7) * 18, g.cz + Math.sin(g.a) * g.r);
      // heading follows the circle, banked into the turn
      const heading = Math.atan2(-Math.sin(g.a) * Math.sign(g.w), Math.cos(g.a) * Math.sign(g.w));
      g.mesh.rotation.set(0, heading, -0.35 * Math.sign(g.w), 'YXZ');
    }
  };
  // they have been about before anybody looked: their prints are there already
  for (let i = 0; i < 900; i++) {
    wild.step(0.1, 10, []);
    track();
  }
  return { group, herds, pastures, wild, cattle, update, setRested, setBuilt: (list) => void (built = list) };
}
