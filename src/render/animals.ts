import * as THREE from 'three/webgpu';
import { Fn, attribute, positionLocal, sin, time, vec3 } from 'three/tsl';
import { mulberry32 } from '../core/rng';
import { Scatter } from '../gen/scatter';
import { World } from '../gen/terrain';
import { applyWorldLighting } from './lighting';
import { MeshBuilder, rgb, scaleRgb } from './meshBuilder';
import { N } from './shared';

const ANIMAL_SCALE = 1.7;

/** Chamois: stocky mountain goat-antelope with short hooked horns. Faces +z. */
function buildChamois(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const coat = rgb('#5b4334');
  const dark = rgb('#2c221c');
  const pale = rgb('#d9c8ad');
  const M = () => new THREE.Matrix4();
  // body, deeper at the chest
  b.box([-0.2, 0.62, -0.55], [0.2, 1.02, 0.1], coat, scaleRgb(coat, 0.8));
  b.box([-0.22, 0.6, 0.05], [0.22, 1.08, 0.55], coat, scaleRgb(coat, 0.8));
  b.box([-0.06, 0.92, -0.62], [0.06, 1.02, -0.52], pale);
  // legs
  for (const [x, z] of [[-0.14, 0.42], [0.14, 0.42], [-0.13, -0.45], [0.13, -0.45]]) {
    b.box([x - 0.055, 0, z - 0.055], [x + 0.055, 0.66, z + 0.055], dark);
  }
  // neck and head
  b.push(M().makeTranslation(0, 0.98, 0.5).multiply(M().makeRotationX(-0.75)));
  b.box([-0.11, 0, -0.1], [0.11, 0.5, 0.12], coat);
  b.pop();
  b.box([-0.1, 1.3, 0.62], [0.1, 1.52, 0.98], coat, dark);
  b.box([-0.07, 1.3, 0.94], [0.07, 1.42, 1.08], pale);
  for (const s of [-1, 1]) {
    b.box([s * 0.07 - 0.02, 1.5, 0.72], [s * 0.07 + 0.02, 1.76, 0.77], dark);
    b.box([s * 0.07 - 0.02, 1.72, 0.64], [s * 0.07 + 0.02, 1.77, 0.74], dark);
    b.box([s * 0.13 - 0.03, 1.48, 0.62], [s * 0.13 + 0.03, 1.6, 0.67], coat);
  }
  return b.build();
}

/** A dairy cow of the valley: red-brown with a white face, belly and socks, a bell at the neck. Faces +z. */
function buildCow(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const coat = rgb('#8a4a2a');
  const pale = rgb('#efe6d6');
  const dark = rgb('#3a2a20');
  const pink = rgb('#d9a79a');
  const brass = rgb('#c9a23c');
  const M = () => new THREE.Matrix4();
  // barrel of a body, a little deeper at the belly
  b.box([-0.34, 0.74, -0.9], [0.34, 1.38, 0.72], coat, scaleRgb(coat, 0.82));
  b.box([-0.3, 0.66, -0.6], [0.3, 0.78, 0.5], pale);
  b.box([-0.345, 0.95, -0.25], [0.345, 1.3, 0.2], pale);
  // legs with white socks
  for (const [x, z] of [[-0.24, 0.52], [0.24, 0.52], [-0.24, -0.72], [0.24, -0.72]]) {
    b.box([x - 0.08, 0.28, z - 0.08], [x + 0.08, 0.8, z + 0.08], coat);
    b.box([x - 0.075, 0.06, z - 0.075], [x + 0.075, 0.3, z + 0.075], pale);
    b.box([x - 0.08, 0, z - 0.08], [x + 0.08, 0.07, z + 0.08], dark);
  }
  // udder and tail
  b.box([-0.14, 0.56, -0.5], [0.14, 0.7, -0.2], pink);
  b.box([-0.03, 0.7, -0.95], [0.03, 1.3, -0.89], coat);
  b.box([-0.05, 0.56, -0.96], [0.05, 0.72, -0.88], dark);
  // neck down to the grass, and the head
  b.push(M().makeTranslation(0, 1.16, 0.66).multiply(M().makeRotationX(0.95)));
  b.box([-0.17, -0.12, 0], [0.17, 0.2, 0.62], coat);
  b.pop();
  b.box([-0.17, 0.5, 1.02], [0.17, 0.86, 1.42], pale, pale);
  b.box([-0.175, 0.72, 1.0], [0.175, 0.88, 1.2], coat);
  b.box([-0.13, 0.48, 1.38], [0.13, 0.66, 1.5], pink);
  for (const s of [-1, 1]) {
    b.box([s * 0.2 - 0.07, 0.76, 1.02], [s * 0.2 + 0.07, 0.84, 1.1], coat);
    b.box([s * 0.13 - 0.025, 0.86, 1.04], [s * 0.13 + 0.025, 0.98, 1.09], pale);
  }
  b.box([-0.07, 0.62, 0.9], [0.07, 0.76, 1.0], brass);
  return b.build();
}

/** Eagle with spread wings; aData.x marks how far along the wing a vertex is, for the flap. */
function buildEagle(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const brown = rgb('#3b2c22');
  const tip = rgb('#1e1713');
  const gold = rgb('#c9a35a');
  b.box([-0.12, -0.08, -0.45], [0.12, 0.1, 0.4], brown);
  b.box([-0.08, -0.02, 0.4], [0.08, 0.1, 0.62], gold);
  b.tri([-0.18, 0, -0.45], [0.18, 0, -0.45], [0, 0, -0.85], brown, brown, tip, [0, 1, 0]);
  for (const s of [-1, 1]) {
    b.tri([s * 0.1, 0.03, 0.3], [s * 0.1, 0.03, -0.25], [s * 1.1, 0.03, 0.05], brown, brown, brown, [0, 1, 0], 0, 0, 0.5);
    b.tri([s * 0.1, 0.03, -0.25], [s * 1.1, 0.03, -0.3], [s * 1.1, 0.03, 0.05], brown, brown, brown, [0, 1, 0], 0, 0.5, 0.5);
    b.tri([s * 1.1, 0.03, 0.05], [s * 1.1, 0.03, -0.3], [s * 2.0, 0.03, -0.25], brown, brown, tip, [0, 1, 0], 0.5, 0.5, 1);
  }
  return b.build();
}

export interface Animals {
  group: THREE.Group;
  herds: { x: number; z: number }[];
  /** where the cows graze in summer */
  pastures: { x: number; z: number }[];
  /** the pistes rested for the summer: a few cows are put out on each, at these places */
  setRested(spots: { x: number; z: number }[]): void;
  /** `summer` brings the cows up to the pastures */
  update(dt: number, summer?: boolean): void;
}

export function createAnimals(world: World, scatter: Scatter): Animals {
  const rnd = mulberry32(world.seed * 211 + 5);
  const half = world.size / 2;
  const group = new THREE.Group();
  const aColor: N = attribute('aColor', 'vec3');
  const aData: N = attribute('aData', 'vec2');

  const coatMat = new THREE.MeshLambertNodeMaterial();
  coatMat.colorNode = aColor;
  applyWorldLighting(coatMat);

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
  interface Beast { hx: number; hz: number; x: number; z: number; yaw: number; turn: number; pause: number }
  const beasts: Beast[] = [];
  for (const h of herds) {
    const n = 3 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      beasts.push({ hx: h.x, hz: h.z, x: h.x + (rnd() - 0.5) * 50, z: h.z + (rnd() - 0.5) * 50, yaw: rnd() * 6.28, turn: 0, pause: rnd() * 6 });
    }
  }
  const herdMesh = new THREE.InstancedMesh(buildChamois(), coatMat, Math.max(1, beasts.length));
  herdMesh.castShadow = true;
  herdMesh.frustumCulled = false;
  group.add(herdMesh);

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
  const cows: Beast[] = [];
  for (const h of pastures) {
    const n = 5 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) cows.push({ hx: h.x, hz: h.z, x: h.x + (rnd() - 0.5) * 70, z: h.z + (rnd() - 0.5) * 70, yaw: rnd() * 6.28, turn: 0, pause: rnd() * 9 });
  }
  const cowMesh = new THREE.InstancedMesh(buildCow(), coatMat, Math.max(1, cows.length));
  cowMesh.castShadow = true;
  cowMesh.frustumCulled = false;
  cowMesh.visible = false;
  group.add(cowMesh);
  // and on the pistes the owner rests for the summer: the farmer's cattle graze them
  const REST_CAP = 72;
  let rested: Beast[] = [];
  let restKey = '';
  const restMesh = new THREE.InstancedMesh(buildCow(), coatMat, REST_CAP);
  restMesh.castShadow = true;
  restMesh.frustumCulled = false;
  restMesh.visible = false;
  restMesh.count = 0;
  group.add(restMesh);
  const setRested = (spots: { x: number; z: number }[]): void => {
    const k = spots.map((p0) => `${Math.round(p0.x)},${Math.round(p0.z)}`).join(';');
    if (k === restKey) return;
    restKey = k;
    rested = [];
    for (const h of spots) {
      for (let i = 0; i < 3 && rested.length < REST_CAP; i++) rested.push({ hx: h.x, hz: h.z, x: h.x + (rnd() - 0.5) * 26, z: h.z + (rnd() - 0.5) * 26, yaw: rnd() * 6.28, turn: 0, pause: rnd() * 9 });
    }
    restMesh.count = rested.length;
  };

  // eagles ride circles over the valley; wings flex gently
  const eagleMat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  eagleMat.colorNode = aColor;
  eagleMat.positionNode = Fn(() => {
    const flap = sin(time.mul(2.2).add(positionLocal.x.mul(0.01)));
    return positionLocal.add(vec3(0, aData.x.mul(aData.x).mul(flap.mul(0.5).add(0.25)), 0));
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
  const s = new THREE.Vector3(ANIMAL_SCALE, ANIMAL_SCALE, ANIMAL_SCALE);
  /** graze, amble a few steps, graze again; drift back toward the herd */
  const graze = (list: Beast[], mesh: THREE.InstancedMesh, dt: number, range: number, pace: number, rest: number) => {
    for (let i = 0; i < list.length; i++) {
      const bst = list[i];
      bst.pause -= dt;
      if (bst.pause < 0) {
        const home = Math.atan2(bst.hx - bst.x, bst.hz - bst.z);
        bst.turn = Math.hypot(bst.hx - bst.x, bst.hz - bst.z) > range ? home : bst.yaw + (rnd() - 0.5) * 2.4;
        bst.pause = rest + rnd() * rest * 2.3;
      }
      const moving = bst.pause > rest * 0.9;
      let d = bst.turn - bst.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      bst.yaw += d * Math.min(1, dt * 1.5);
      if (moving) {
        bst.x += Math.sin(bst.yaw) * pace * dt;
        bst.z += Math.cos(bst.yaw) * pace * dt;
      }
      const y = world.heightAt(bst.x, bst.z);
      // stand square to the slope
      const ahead = world.heightAt(bst.x + Math.sin(bst.yaw) * 1.5, bst.z + Math.cos(bst.yaw) * 1.5);
      p.set(bst.x, y, bst.z);
      e.set(Math.atan((y - ahead) / 1.5) * 0.9, bst.yaw, 0, 'YXZ');
      q.setFromEuler(e);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  const update = (dt: number, summer = false) => {
    graze(beasts, herdMesh, dt, 45, 0.9, 3);
    cowMesh.visible = summer && cows.length > 0;
    if (cowMesh.visible) graze(cows, cowMesh, dt, 55, 0.45, 7);
    restMesh.visible = summer && rested.length > 0;
    if (restMesh.visible) graze(rested, restMesh, dt, 16, 0.4, 8);
    for (const g of eagles) {
      g.a += g.w * dt;
      g.mesh.position.set(g.cx + Math.cos(g.a) * g.r, g.h + Math.sin(g.a * 0.7) * 18, g.cz + Math.sin(g.a) * g.r);
      // heading follows the circle, banked into the turn
      const heading = Math.atan2(-Math.sin(g.a) * Math.sign(g.w), Math.cos(g.a) * Math.sign(g.w));
      g.mesh.rotation.set(0, heading, -0.35 * Math.sign(g.w), 'YXZ');
    }
  };
  update(0);
  graze(cows, cowMesh, 0, 55, 0.45, 7);
  return { group, herds, pastures, update, setRested };
}
