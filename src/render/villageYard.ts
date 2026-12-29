import * as THREE from 'three/webgpu';
import { World } from '../gen/terrain';
import { MeshBuilder, RGB, SURF, V3, rgb, scaleRgb } from './meshBuilder';
import { snowHeap } from './roofSnow';

/**
 * What stands about the village's houses, all in one mesh: lamps, fences, the fountain and its
 * benches, heaps of shovelled snow. Whatever the resort builds takes the place of what stood there:
 * `sync` looks, now and then, and leaves out what is in its way. (The garden trees are the forest's
 * own, see gen/scatter.ts.)
 */
export interface VillageYard {
  mesh: THREE.Mesh;
  /** every frame; `taken` says whether the resort has something standing on a place */
  update(dt: number, taken: (x: number, z: number, r: number) => boolean): void;
}

const IRON = rgb('#2f3336');
const WOOD = rgb('#8a6542');
const OLD = rgb('#94836d');
const STONE = rgb('#a89e91');
const SNOW = rgb('#f5f8fc');
const LANTERN = rgb('#f6dfae');

const M = () => new THREE.Matrix4();

/** How high the light of a street lamp hangs, m. */
export const LAMP_HIGH = 5.2;

function lamp(b: MeshBuilder): void {
  b.surf = SURF.stone;
  b.cylinder(0, 0, -0.6, 0.35, 0.3, 0.26, 6, STONE, true, 0.6);
  b.surf = SURF.paint;
  b.cylinder(0, 0, 0.35, LAMP_HIGH - 0.35, 0.1, 0.07, 6, IRON);
  b.cylinder(0, 0, 0.35, 0.8, 0.17, 0.11, 6, IRON);
  // the lantern: a lit glass, wider above than below, under a little roof
  b.surf = SURF.plain;
  b.cylinder(0, 0, LAMP_HIGH - 0.35, LAMP_HIGH - 0.25, 0.2, 0.24, 6, IRON, true);
  const glow = b.forceGlow;
  b.forceGlow = 1;
  b.cylinder(0, 0, LAMP_HIGH - 0.25, LAMP_HIGH + 0.32, 0.19, 0.3, 6, LANTERN);
  b.forceGlow = glow;
  b.surf = SURF.paint;
  b.cylinder(0, 0, LAMP_HIGH + 0.32, LAMP_HIGH + 0.62, 0.42, 0.1, 6, IRON, true);
  b.forceSnow = 2;
  b.surf = SURF.plain;
  b.cylinder(0, 0, LAMP_HIGH + 0.4, LAMP_HIGH + 0.78, 0.44, 0.13, 7, SNOW, true);
  b.forceSnow = null;
}

function fence(b: MeshBuilder, p: V3, q: V3, kind: number, i: number): void {
  const len = Math.hypot(q[0] - p[0], q[2] - p[2]);
  const ux = (q[0] - p[0]) / len;
  const uz = (q[2] - p[2]) / len;
  const at = (f: number, up: number, out = 0): V3 => [p[0] + (q[0] - p[0]) * f - uz * out, p[1] + (q[1] - p[1]) * f + up, p[2] + (q[2] - p[2]) * f + ux * out];
  if (kind === 2) {
    // a dry-stone wall, its top uneven and white
    b.surf = SURF.stone;
    b.push(M().makeTranslation(p[0], p[1], p[2]).multiply(M().makeRotationY(Math.atan2(ux, uz))));
    const h = 0.95 + ((i * 7) % 4) * 0.05;
    const drop = q[1] - p[1];
    b.box([-0.26, -0.7 + Math.min(0, drop), -0.02], [0.26, h + Math.max(0, drop) * 0.5, len + 0.02], scaleRgb(STONE, 0.93 + ((i * 5) % 3) * 0.05));
    b.surf = SURF.plain;
    b.forceSnow = 2;
    b.box([-0.29, h + Math.max(0, drop) * 0.5, -0.02], [0.29, h + 0.26 + Math.max(0, drop) * 0.5, len + 0.02], scaleRgb(SNOW, 0.9), SNOW);
    b.forceSnow = null;
    b.pop();
    return;
  }
  b.surf = SURF.plain;
  const col = kind === 0 ? WOOD : OLD;
  const post = at(0, 0);
  b.box([post[0] - 0.09, post[1] - 0.6, post[2] - 0.09], [post[0] + 0.09, post[1] + 1.32, post[2] + 0.09], scaleRgb(col, 0.85));
  b.forceSnow = 2;
  b.box([post[0] - 0.12, post[1] + 1.32, post[2] - 0.12], [post[0] + 0.12, post[1] + 1.5, post[2] + 0.12], SNOW);
  b.forceSnow = null;
  if (kind === 0) {
    for (const h of [0.45, 0.95]) b.beam(at(0, h), at(1, h), 0.05, scaleRgb(col, 0.9), 0.8);
    const n = Math.max(3, Math.round(len / 0.36));
    for (let k = 0; k < n; k++) {
      const c = at((k + 0.5) / n, 0, 0.09);
      const top = 1.12 + ((k * 5 + i) % 3) * 0.04;
      b.push(M().makeTranslation(c[0], c[1], c[2]).multiply(M().makeRotationY(Math.atan2(ux, uz))));
      b.quad([0.03, 0.1, -0.1], [0.03, 0.1, 0.1], [0.03, top, 0.1], [0.03, top, -0.1], scaleRgb(col, 0.96 + ((k * 3 + i) % 4) * 0.05), [1, 0, 0]);
      b.quad([-0.02, 0.1, -0.1], [-0.02, 0.1, 0.1], [-0.02, top, 0.1], [-0.02, top, -0.1], scaleRgb(col, 0.9), [-1, 0, 0]);
      b.pop();
    }
  } else {
    // split rails, each a little out of true
    [0.42, 0.8, 1.18].forEach((h, k) => b.beam(at(-0.06, h + ((i + k) % 3) * 0.04), at(1.06, h + ((i + k + 1) % 3) * 0.04), 0.07, scaleRgb(col, 0.92 + ((i + k) % 3) * 0.07), 1));
  }
}

function fountain(b: MeshBuilder): void {
  const n = 10;
  b.surf = SURF.stone;
  // a step, the basin and its rim
  b.cylinder(0, 0, -0.8, 0.26, 3.3, 3.2, n, scaleRgb(STONE, 0.94), true, 0.75);
  b.cylinder(0, 0, 0.26, 1.15, 2.5, 2.6, n, STONE);
  const ring = (r0: number, r1: number, y: number, col: RGB, snow: number): void => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const c = ((i + 1) / n) * Math.PI * 2;
      b.quad([Math.cos(a) * r0, y, Math.sin(a) * r0], [Math.cos(c) * r0, y, Math.sin(c) * r0], [Math.cos(c) * r1, y, Math.sin(c) * r1], [Math.cos(a) * r1, y, Math.sin(a) * r1], col, [0, 1, 0], snow);
    }
  };
  ring(2.6, 2.15, 1.15, scaleRgb(STONE, 1.08), 1);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = ((i + 1) / n) * Math.PI * 2;
    b.quad([Math.cos(a) * 2.15, 0.7, Math.sin(a) * 2.15], [Math.cos(c) * 2.15, 0.7, Math.sin(c) * 2.15], [Math.cos(c) * 2.15, 1.15, Math.sin(c) * 2.15], [Math.cos(a) * 2.15, 1.15, Math.sin(a) * 2.15], scaleRgb(STONE, 0.75), [-Math.cos((a + c) / 2), 0, -Math.sin((a + c) / 2)]);
  }
  b.surf = SURF.water;
  ring(0, 2.15, 0.92, rgb('#7fb0c6'), 0);
  // the column, a bowl on it, and a carved top
  b.surf = SURF.stone;
  b.cylinder(0, 0, 0.7, 2.5, 0.42, 0.3, 8, STONE);
  b.cylinder(0, 0, 2.3, 2.75, 0.4, 1.15, 8, STONE);
  b.cylinder(0, 0, 2.75, 2.85, 1.15, 1.15, 8, scaleRgb(STONE, 1.06), true, 1);
  b.cylinder(0, 0, 2.85, 3.9, 0.26, 0.16, 8, STONE);
  b.cylinder(0, 0, 3.9, 4.3, 0.3, 0.05, 8, scaleRgb(STONE, 1.05), true, 1);
  // the spouts, and winter's ice on them
  b.surf = SURF.paint;
  for (let q = 0; q < 4; q++) {
    const a = (q * Math.PI) / 2 + 0.4;
    const x = Math.cos(a);
    const z = Math.sin(a);
    b.beam([x * 0.3, 2.02, z * 0.3], [x * 0.95, 1.95, z * 0.95], 0.05, IRON);
    b.beam([x * 0.93, 1.95, z * 0.93], [x * 1.02, 0.92, z * 1.02], 0.035, rgb('#cfe6f2'));
  }
  b.surf = SURF.plain;
}

/** The square's paving: setts laid on the ground, swept so that they show grey through the winter's snow. */
function paving(b: MeshBuilder, r: number, y: (x: number, z: number) => number): void {
  b.surf = SURF.stone;
  const n = 28;
  const at = (q: number, i: number): V3 => {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * q;
    const z = Math.sin(a) * q;
    return [x, y(x, z) + (q >= r ? -0.05 : 0.07), z];
  };
  const rings = [3, r * 0.55, r - 0.25, r];
  const snow = [0.42, 0.34, 0.6, 1];
  const col = rgb('#a69a8a');
  for (let k = 0; k + 1 < rings.length; k++) {
    for (let i = 0; i < n; i++) {
      const [p, q, u, v] = [at(rings[k], i), at(rings[k], i + 1), at(rings[k + 1], i + 1), at(rings[k + 1], i)];
      b.tri(p, q, u, col, col, col, [0, 1, 0], snow[k], snow[k], snow[k + 1]);
      b.tri(p, u, v, col, col, col, [0, 1, 0], snow[k], snow[k + 1], snow[k + 1]);
    }
  }
  b.surf = SURF.plain;
}

function bench(b: MeshBuilder): void {
  b.surf = SURF.planks;
  b.box([-1.15, 0.66, -0.28], [1.15, 0.75, 0.3], WOOD, scaleRgb(WOOD, 1.1), 0.9);
  b.box([-1.15, 0.95, -0.4], [1.15, 1.35, -0.32], WOOD, WOOD, 0.9);
  b.surf = SURF.paint;
  for (const s of [-0.95, 0.95]) {
    b.box([s - 0.05, -0.3, -0.25], [s + 0.05, 0.66, 0.25], IRON);
    b.beam([s, 0.6, -0.3], [s, 1.35, -0.4], 0.04, IRON);
  }
  b.surf = SURF.plain;
}

export function createVillageYard(world: World, material: THREE.Material): VillageYard | null {
  const Y = world.yards;
  const sq = world.lanes?.square ?? null;
  if (!Y) return null;
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  let key = '-';
  let wait = 0;
  const H = (x: number, z: number): number => world.heightAt(x, z);
  const build = (keep: boolean[]): void => {
    const b = new MeshBuilder();
    let i = 0;
    const set = (x: number, y: number, z: number, rot: number, draw: () => void): void => {
      b.push(M().makeTranslation(x, y, z).multiply(M().makeRotationY(rot)));
      draw();
      b.pop();
    };
    for (const l of Y.lamps) if (keep[i++]) set(l.x, H(l.x, l.z), l.z, l.rot, () => lamp(b));
    Y.fences.forEach((f, k) => {
      if (keep[i++]) fence(b, [f.ax, H(f.ax, f.az), f.az], [f.bx, H(f.bx, f.bz), f.bz], f.kind, k);
    });
    for (const h of Y.heaps) if (keep[i++]) snowHeap(b, h.x, H(h.x, h.z), h.z, h.r, h.h, h.x);
    for (const q of Y.benches) if (keep[i++]) set(q.x, H(q.x, q.z), q.z, q.rot, () => bench(b));
    if (sq && keep[i++]) {
      const y = H(sq.x, sq.z);
      set(sq.x, y, sq.z, 0, () => {
        paving(b, sq.r - 0.4, (x, z) => H(sq.x + x, sq.z + z) - y);
        fountain(b);
      });
    }
    mesh.geometry.dispose();
    mesh.geometry = b.build();
    mesh.visible = b.triangles > 0;
  };
  return {
    mesh,
    update(dt, taken) {
      wait -= dt;
      if (wait > 0) return;
      wait = 1.5;
      const keep = [
        ...Y.lamps.map((l) => !taken(l.x, l.z, 0.6)),
        ...Y.fences.map((f) => !taken((f.ax + f.bx) / 2, (f.az + f.bz) / 2, 1)),
        ...Y.heaps.map((h) => !taken(h.x, h.z, h.r)),
        ...Y.benches.map((q) => !taken(q.x, q.z, 1)),
        ...(sq ? [!taken(sq.x, sq.z, 3.3)] : []),
      ];
      // (and again where the ground under them has been moved)
      let ground = 0;
      for (const l of Y.lamps) ground += H(l.x, l.z);
      for (const f of Y.fences) ground += H(f.ax, f.az);
      const next = keep.map((k) => (k ? 1 : 0)).join('') + ground.toFixed(1);
      if (next === key) return;
      key = next;
      build(keep);
    },
  };
}
