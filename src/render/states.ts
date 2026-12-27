import * as THREE from 'three/webgpu';
import { attribute, float, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { RGB, rgb } from './meshBuilder';
import { N, U } from './shared';

/**
 * The map of what is open and shut: a ribbon along every run and trail and a line along every
 * lift, each in the colour of what it is today, and a disc where each of the resort's houses
 * stands. A run roped off along part of it changes colour where the ropes are.
 */
export interface StateLine {
  /** x,y,z along it */
  pts: number[];
  /** metres across, before the eye's distance is counted */
  width: number;
  tint: string;
  /** stretches of it in another colour: from one point to another (indices into the points), both counted */
  parts?: { from: number; to: number; tint: string }[];
  /** a lift: it hangs at the heights given; anything else lies on the ground */
  lift?: boolean;
}
export interface StateSpot {
  x: number;
  z: number;
  tint: string;
}
export interface StateView {
  group: THREE.Group;
  set(lines: StateLine[], spots: StateSpot[], scale?: number): void;
  show(on: boolean): void;
}

const MAX_VERTS = 60000;
const DISC = 14;
const RIM: RGB = [0.035, 0.045, 0.06];

export function createStateView(world: World): StateView {
  const group = new THREE.Group();
  group.visible = false;
  // unlit and brightened against the exposure, as the planning overlays are
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain), 1);
  mat.opacityNode = float(0.92);
  mat.fog = false;

  const pos = new Float32Array(MAX_VERTS * 3);
  const col = new Float32Array(MAX_VERTS * 3);
  const idx = new Uint32Array(MAX_VERTS * 3);
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3);
  const colAttr = new THREE.BufferAttribute(col, 3);
  const idxAttr = new THREE.BufferAttribute(idx, 1);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  idxAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('tint', colAttr);
  geo.setIndex(idxAttr);
  geo.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  group.add(mesh);

  let v = 0;
  let q = 0;
  const put = (x: number, y: number, z: number, c: RGB): number => {
    pos[v * 3] = x;
    pos[v * 3 + 1] = y;
    pos[v * 3 + 2] = z;
    col[v * 3] = c[0];
    col[v * 3 + 1] = c[1];
    col[v * 3 + 2] = c[2];
    return v++;
  };
  const tri = (a: number, b: number, c: number): void => {
    idx[q++] = a;
    idx[q++] = b;
    idx[q++] = c;
  };

  /** One ribbon: `hw` metres to each side, `up` metres over the ground (or over the heights given, for a lift). */
  const ribbon = (l: StateLine, hw: number, up: number, face: RGB | null): void => {
    const n = l.pts.length / 3;
    if (n < 2 || v + n * 2 > MAX_VERTS) return;
    const main = face ?? rgb(l.tint);
    const parts = face || !l.parts ? [] : l.parts.map((p) => ({ from: p.from, to: p.to, c: rgb(p.tint) }));
    let prev = -1;
    for (let i = 0; i < n; i++) {
      const x = l.pts[i * 3];
      const z = l.pts[i * 3 + 2];
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      const dx = l.pts[b * 3] - l.pts[a * 3];
      const dz = l.pts[b * 3 + 2] - l.pts[a * 3 + 2];
      const len = Math.hypot(dx, dz) || 1;
      const px = (-dz / len) * hw;
      const pz = (dx / len) * hw;
      const c = parts.find((p) => i >= p.from && i <= p.to)?.c ?? main;
      // (on the ground each edge takes the height of the ground under it, so a ribbon across a slope does not sink into it)
      const y0 = l.lift ? l.pts[i * 3 + 1] + up : world.heightAt(x + px, z + pz) + up;
      const y1 = l.lift ? l.pts[i * 3 + 1] + up : world.heightAt(x - px, z - pz) + up;
      const at = put(x + px, y0, z + pz, c);
      put(x - px, y1, z - pz, c);
      if (prev >= 0) {
        tri(prev, prev + 1, at);
        tri(prev + 1, at + 1, at);
      }
      prev = at;
    }
  };

  /** A disc lying on the ground. */
  const disc = (x: number, z: number, r: number, c: RGB, up: number): void => {
    if (v + DISC + 1 > MAX_VERTS) return;
    const mid = put(x, world.heightAt(x, z) + up, z, c);
    for (let i = 0; i < DISC; i++) {
      const a = (i / DISC) * Math.PI * 2;
      put(x + Math.cos(a) * r, world.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r) + up, z + Math.sin(a) * r, c);
    }
    for (let i = 0; i < DISC; i++) tri(mid, mid + 1 + i, mid + 1 + ((i + 1) % DISC));
  };

  return {
    group,
    set(lines, spots, scale = 1) {
      v = 0;
      q = 0;
      // the runs first and the lifts over them, each with a dark rim under its colour
      const order = [...lines].sort((a, b) => Number(!!a.lift) - Number(!!b.lift));
      for (const l of order) {
        // (a ribbon keeps a least width on the screen: from far off a narrow run would be a hair)
        const hw = Math.max(l.width / 2, (l.lift ? 5 : 9) * scale);
        ribbon(l, hw + 2.2 * scale, l.lift ? 13 : 5, RIM);
        ribbon(l, hw, l.lift ? 14 : 6, null);
      }
      for (const s of spots) {
        const r = 9 + 16 * scale;
        disc(s.x, s.z, r + 2.4 * scale, RIM, 7);
        disc(s.x, s.z, r, rgb(s.tint), 8);
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      idxAttr.needsUpdate = true;
      geo.setDrawRange(0, q);
    },
    show(on) {
      group.visible = on;
    },
  };
}
