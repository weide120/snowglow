import * as THREE from 'three/webgpu';
import { Fn, attribute, color, mix, positionWorld, smoothstep } from 'three/tsl';
import { hash2 } from '../core/rng';
import { ROCK_STRIDE, Scatter } from '../gen/scatter';
import { World } from '../gen/terrain';
import { applyWorldLighting } from './lighting';
import { MeshBuilder, RGB, mixRgb, rgb } from './meshBuilder';
import { N, U } from './shared';
import { tune } from './tune';

/** A lumpy faceted boulder. aData.x carries how much the face looks upward. */
function buildRock(seed: number): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const ico = new THREE.IcosahedronGeometry(1, 1);
  const p = ico.getAttribute('position');
  const light = rgb('#9a958e');
  const dark = rgb('#5f5b57');
  const warm = rgb('#8d7f6c');
  const vert = (i: number): [number, number, number] => {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const j = 0.72 + 0.5 * hash2(Math.round(x * 91 + z * 37), Math.round(y * 83 - z * 53), seed);
    // flat-bottomed, wider than tall
    return [x * j * 1.15, Math.max(-0.35, y * j * 0.8), z * j];
  };
  for (let i = 0; i < p.count; i += 3) {
    const a = vert(i);
    const c = vert(i + 1);
    const d = vert(i + 2);
    const out: [number, number, number] = [a[0] + c[0] + d[0], a[1] + c[1] + d[1], a[2] + c[2] + d[2]];
    const ny = (out[1] / (Math.hypot(out[0], out[1], out[2]) || 1)) * 0.5 + 0.5;
    const r = hash2(i, seed, 5);
    const col: RGB = mixRgb(mixRgb(dark, light, ny * 0.8 + r * 0.25), warm, r > 0.7 ? 0.5 : 0);
    const up = Math.max(0, ny * 2 - 1.05);
    b.tri(a, c, d, col, col, col, out, up, up, up);
  }
  ico.dispose();
  return b.build();
}

export interface Rocks {
  group: THREE.Group;
  /** hide boulders that lie on a run or on cleared ground, show the rest */
  refresh(world: World): void;
  /** each frame: which boulders are worth drawing from where the eye is; `pixels` is the height of the picture */
  update(camera: THREE.Camera, pixels: number): void;
}

export function createRocks(scatter: Scatter): Rocks {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 });
  const aColor: N = attribute('aColor', 'vec3');
  const aData: N = attribute('aData', 'vec2');
  mat.colorNode = Fn(() => {
    // snow caps where snow lies, moss on the shoulders in summer
    const winter = smoothstep(U.snowLine.sub(40), U.snowLine.add(40), positionWorld.y);
    const moss = mix(aColor, color('#6f8f3a'), smoothstep(0.25, 0.8, aData.x).mul(U.season).mul(0.55));
    return mix(moss, color('#f4f8fd'), smoothstep(0.1, 0.45, aData.x).mul(winter));
  })();
  applyWorldLighting(mat);

  // Boulders are drawn in squares of 960 m, each of the three shapes in a batch of its own: a square
  // out of the picture is not drawn, and from far off only the boulders of a square that still
  // cover a point of the picture are (the biggest: each batch keeps its boulders largest first).
  const group = new THREE.Group();
  const variants = 3;
  const BATCH = 960;
  const r = scatter.rocks;
  const buckets = new Map<number, number[]>();
  for (let i = 0; i < scatter.rockCount; i++) {
    const o = i * ROCK_STRIDE;
    const key = ((Math.floor(r[o] / BATCH) + 64) * 128 + Math.floor(r[o + 2] / BATCH) + 64) * variants + (i % variants);
    const list = buckets.get(key);
    if (list) list.push(i);
    else buckets.set(key, [i]);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const rockMatrix = (idx: number): THREE.Matrix4 => {
    const o = idx * ROCK_STRIDE;
    p.set(r[o], r[o + 1], r[o + 2]);
    e.set((r[o + 6] - 0.5) * 0.5, r[o + 4], (hash2(idx, 3, 8) - 0.5) * 0.5);
    q.setFromEuler(e);
    s.set(r[o + 3], r[o + 3] * r[o + 5], r[o + 3] * (0.8 + r[o + 6] * 0.5));
    return m.compose(p, q, s);
  };
  const shapes = [0, 1, 2].map((v) => buildRock(40 + v * 7));
  const gone = new Uint8Array(scatter.rockCount);
  interface Batch {
    mesh: THREE.InstancedMesh;
    list: number[];
    /** the boulders' sizes, largest first */
    sizes: Float32Array;
    centre: THREE.Vector3;
    radius: number;
  }
  const batches: Batch[] = [];
  for (const [key, list] of buckets) {
    list.sort((a, b) => r[b * ROCK_STRIDE + 3] - r[a * ROCK_STRIDE + 3]);
    const mesh = new THREE.InstancedMesh(shapes[key % variants], mat, list.length);
    list.forEach((idx, n) => mesh.setMatrixAt(n, rockMatrix(idx)));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    batches.push({ mesh, list, sizes: Float32Array.from(list, (idx) => r[idx * ROCK_STRIDE + 3]), centre: mesh.boundingSphere!.center.clone(), radius: mesh.boundingSphere!.radius });
  }
  const removed = new THREE.Matrix4().makeScale(0, 0, 0);
  return {
    group,
    refresh(world) {
      const half = world.size / 2;
      for (const b of batches) {
        let dirty = false;
        b.list.forEach((idx, n) => {
          const o = idx * ROCK_STRIDE;
          const k = Math.round((r[o + 2] + half) / world.cell) * world.grid + Math.round((r[o] + half) / world.cell);
          const g = world.cleared[k] || world.pisteCover[k] > 0.02 ? 1 : 0;
          if (g === gone[idx]) return;
          gone[idx] = g;
          b.mesh.setMatrixAt(n, g ? removed : rockMatrix(idx));
          dirty = true;
        });
        if (dirty) b.mesh.instanceMatrix.needsUpdate = true;
      }
    },
    update(camera, pixels) {
      // a boulder is some 2.2 times its size across: it is drawn while that covers a point and a half of the picture
      const fov = (camera as THREE.PerspectiveCamera).fov ?? 50;
      const perMetre = tune.rocksFar ? (1.5 * 2 * Math.tan((fov * Math.PI) / 360)) / (2.2 * Math.max(1, pixels)) : 0;
      for (const b of batches) {
        const least = Math.max(0, camera.position.distanceTo(b.centre) - b.radius) * perMetre;
        // how many of the batch are at least that large (they are kept largest first)
        let lo = 0;
        let hi = b.sizes.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (b.sizes[mid] >= least) lo = mid + 1;
          else hi = mid;
        }
        b.mesh.count = lo;
        b.mesh.visible = lo > 0;
      }
    },
  };
}
