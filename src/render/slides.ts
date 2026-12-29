import * as THREE from 'three/webgpu';
import { tune } from './tune';
import { World } from '../gen/terrain';
import type { AvPath } from '../sim/avalanche';
import { applyWorldLighting } from './lighting';

/**
 * Avalanches as they are seen: a cloud of powder that rolls down the path, and the heap of
 * blocks it leaves where it stops. Both are a few hundred low-poly lumps; nothing here knows what
 * the slide did.
 */
export interface Slides {
  group: THREE.Group;
  /** a slide comes down this path now; what it leaves lies until `lies` (day and fraction) */
  start(path: AvPath, size: number, lies: number): void;
  /** `dt` in real seconds; `stamp` is the game's day and fraction, by which old heaps melt away */
  update(dt: number, stamp: number): void;
  /** slides rolling at this moment */
  readonly active: number;
}

interface Rolling {
  path: AvPath;
  size: number;
  /** seconds since it let go, and how long it takes to reach its end */
  t: number;
  dur: number;
  last: number;
  hw: number;
  spawned: number;
  lies: number;
}

interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  age: number;
  life: number;
  spin: number;
}

interface Heap {
  first: number;
  count: number;
  until: number;
}

const PUFFS = 1100;
const BLOCKS = 3600;
const HEAPS = 22;

export function createSlides(world: World): Slides {
  const group = new THREE.Group();
  // round and soft: many overlapping balls read as one billowing cloud, where facets read as boulders
  const cloudMat = new THREE.MeshLambertNodeMaterial({ color: new THREE.Color('#f6f9fc') });
  applyWorldLighting(cloudMat);
  const cloud = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 7), cloudMat, PUFFS);
  cloud.frustumCulled = false;
  cloud.count = 0;
  cloud.castShadow = true;
  group.add(cloud);
  const blockMat = new THREE.MeshLambertNodeMaterial({ color: new THREE.Color('#d5dfea'), flatShading: true });
  applyWorldLighting(blockMat);
  const blocks = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), blockMat, BLOCKS);
  blocks.frustumCulled = false;
  blocks.count = BLOCKS;
  blocks.castShadow = true;
  blocks.receiveShadow = true;
  group.add(blocks);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < BLOCKS; i++) blocks.setMatrixAt(i, zero);
  blocks.instanceMatrix.needsUpdate = true;

  const rolling: Rolling[] = [];
  const puffs: Puff[] = [];
  const heaps: Heap[] = [];
  let nextBlock = 0;
  let seed = 1;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let now = 0;

  /** The point a share `f` of the way along the swept part of the line, and the heading there. */
  const along = (r: Rolling, f: number): { x: number; y: number; z: number; dx: number; dz: number } => {
    const p = r.path;
    const s = Math.max(0, Math.min(r.last - 0.001, f * r.last));
    const i = Math.floor(s);
    const t = s - i;
    const j = Math.min(r.last, i + 1);
    const x = p.line[i * 3] + (p.line[j * 3] - p.line[i * 3]) * t;
    const z = p.line[i * 3 + 2] + (p.line[j * 3 + 2] - p.line[i * 3 + 2]) * t;
    let dx = p.line[j * 3] - p.line[i * 3];
    let dz = p.line[j * 3 + 2] - p.line[i * 3 + 2];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    return { x, y: world.heightAt(x, z), z, dx, dz };
  };

  /** Lay the heap where the slide stopped: blocks over the last third of what it swept, thickest at the tongue. */
  const deposit = (r: Rolling): void => {
    const n = Math.min(340, Math.round(55 * r.size + r.hw * 1.6));
    if (heaps.length >= HEAPS) heaps.shift();
    if (nextBlock + n > BLOCKS) nextBlock = 0;
    // (a ring: a heap laid over an old one's blocks takes them)
    for (let k = heaps.length - 1; k >= 0; k--) if (heaps[k].first < nextBlock + n && heaps[k].first + heaps[k].count > nextBlock) heaps.splice(k, 1);
    const first = nextBlock;
    for (let k = 0; k < n; k++) {
      // most of it lies in the tongue at the end; a quarter is strewn down the whole track
      const tongue = rnd() < 0.75;
      const f = tongue ? 1 - Math.pow(rnd(), 1.5) * Math.min(0.3, 260 / (r.last * 16)) : 0.12 + rnd() * 0.88;
      const a = along(r, f);
      const off = (rnd() + rnd() - 1) * r.hw * (tongue ? 0.4 + 0.6 * Math.min(1, (1 - f) * 8 + 0.2) : 0.85);
      const x = a.x - a.dz * off;
      const z = a.z + a.dx * off;
      const s = (tongue ? 1.4 : 1) + rnd() * rnd() * (2.6 + r.size * 1.2);
      pos.set(x, world.heightAt(x, z) + s * 0.25, z);
      e.set(rnd() * 3, rnd() * 3, rnd() * 3);
      q.setFromEuler(e);
      scl.set(s * (0.8 + rnd() * 0.7), s * (0.5 + rnd() * 0.4), s * (0.8 + rnd() * 0.7));
      m.compose(pos, q, scl);
      blocks.setMatrixAt(first + k, m);
    }
    nextBlock += n;
    blocks.instanceMatrix.needsUpdate = true;
    // it lies until the snowcats have cleared the piste, or a couple of days where nobody clears it
    heaps.push({ first, count: n, until: r.lies });
  };

  return {
    group,
    get active() {
      return rolling.length;
    },
    start(path, size, lies) {
      const last = Math.max(2, path.reach[size]);
      const hw = (path.width / 2) * (0.6 + 0.15 * size);
      // a powder avalanche runs at sixty metres a second or so: a long one is half a minute coming
      rolling.push({ path, size, t: 0, dur: Math.min(40, Math.max(5, (last * 16) / 60)), last, hw, spawned: 0, lies });
    },
    update(dt, stamp) {
      now = stamp;
      // the front runs down the line, throwing up powder as it goes: fastest in the middle of its way
      for (let k = rolling.length - 1; k >= 0; k--) {
        const r = rolling[k];
        r.t += dt;
        const f = Math.min(1, r.t / r.dur);
        const front = f * f * (3 - 2 * f);
        const want = Math.floor(r.t * (16 + r.size * 13));
        const len = r.last * 16;
        while (r.spawned < want && puffs.length < PUFFS) {
          r.spawned++;
          // most of it boils up just behind the front; one in three is spray thrown ahead and to the sides
          const spray = rnd() < 0.33;
          const a = along(r, Math.max(0, front - (spray ? -rnd() * 12 : rnd() * rnd() * 70) / len));
          const off = (rnd() - 0.5) * 2 * r.hw * (spray ? 1.25 : 0.95);
          const size = spray ? (1.5 + rnd() * 3) * (0.7 + r.size * 0.2) : (4 + rnd() * rnd() * 11) * (0.55 + r.size * 0.28);
          const speed = spray ? 30 + rnd() * 25 : 8 + rnd() * 16;
          puffs.push({ x: a.x - a.dz * off, y: a.y + size * 0.25, z: a.z + a.dx * off, vx: a.dx * speed - a.dz * off * 0.08, vy: (spray ? 5 : 2) + rnd() * (2 + r.size * 1.6), vz: a.dz * speed + a.dx * off * 0.08, size, age: 0, life: spray ? 1.2 + rnd() * 1.4 : 4 + rnd() * 4.5, spin: rnd() * 6 });
        }
        if (r.t >= r.dur) {
          deposit(r);
          rolling.splice(k, 1);
        }
      }
      // each puff swells, drifts on down the slope, slows, and thins away
      let n = 0;
      for (let k = puffs.length - 1; k >= 0; k--) {
        const p = puffs[k];
        p.age += dt;
        if (p.age >= p.life) {
          puffs.splice(k, 1);
          continue;
        }
        const drag = Math.exp(-dt * 1.1);
        p.vx *= drag;
        p.vz *= drag;
        p.vy *= Math.exp(-dt * 0.8);
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.y = Math.max(world.heightAt(p.x, p.z) + p.size * 0.2, p.y + p.vy * dt - dt * 1.5);
      }
      for (const p of puffs) {
        const a = p.age / p.life;
        const grow = Math.min(1, p.age / 0.5);
        const fade = a > 0.6 ? 1 - (a - 0.6) / 0.4 : 1;
        const s = p.size * (0.3 + 0.7 * grow) * (1 + a * 1.3) * Math.sqrt(Math.max(0, fade));
        pos.set(p.x, p.y, p.z);
        e.set(p.spin + p.age * 0.7, p.spin * 1.7, p.age * 0.5);
        q.setFromEuler(e);
        scl.set(s, s * 0.72, s);
        m.compose(pos, q, scl);
        cloud.setMatrixAt(n++, m);
      }
      cloud.count = n;
      cloud.visible = n > 0;
      if (n) cloud.instanceMatrix.needsUpdate = true;
      // old heaps go
      for (let k = heaps.length - 1; k >= 0; k--) {
        const h = heaps[k];
        if (now < h.until && now > h.until - 3) continue;
        for (let i = 0; i < h.count; i++) blocks.setMatrixAt(h.first + i, zero);
        blocks.instanceMatrix.needsUpdate = true;
        heaps.splice(k, 1);
      }
      // (a block not in a heap has no size: only those up to the last one in use are sent, and none while no heap lies)
      let top = 0;
      for (const h of heaps) top = Math.max(top, h.first + h.count);
      blocks.count = tune.unseen ? Math.max(1, top) : BLOCKS;
      blocks.visible = !tune.unseen || top > 0;
    },
  };
}
