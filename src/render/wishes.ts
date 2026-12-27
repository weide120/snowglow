import * as THREE from 'three/webgpu';
import { attribute, float, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { RGB, rgb } from './meshBuilder';
import { N, U } from './shared';

/**
 * The map of where people are heading: an arched band from each station people got on at to each
 * place they went, wider the more of them, in the colour of the kind of place, with an arrowhead
 * at the far end and a ring on the ground round the place itself.
 */
export interface WishView {
  group: THREE.Group;
  /** the lines and rings to show; the widest line is the one most people took. `scale`: 1 from a long way off, less as the eye comes closer, so the bands keep their width on the screen */
  set(lines: { ax: number; az: number; bx: number; bz: number; n: number; tint: string }[], spots: { x: number; z: number; n: number; tint: string }[], scale?: number): void;
  show(on: boolean): void;
}

const SEG = 22;
const MAX_LINES = 80;
const MAX_SPOTS = 60;
const RING = 24;
const LINE_VERTS = 4 * (SEG + 1) + 6;
const SPOT_VERTS = 4 * RING;
const RIM: RGB = [0.035, 0.045, 0.06];

export function createWishView(world: World): WishView {
  const group = new THREE.Group();
  group.visible = false;
  // unlit and brightened against the exposure, as the planning overlays are
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain), 1);
  mat.opacityNode = float(0.9);
  mat.fog = false;

  const verts = MAX_LINES * LINE_VERTS + MAX_SPOTS * SPOT_VERTS;
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const idx = new Uint32Array(MAX_LINES * (SEG * 12 + 6) + MAX_SPOTS * RING * 12);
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

  /** One band: `grow` metres wider all round and `drop` lower for the dark rim under the coloured face. */
  const band = (l: { ax: number; az: number; bx: number; bz: number }, w: number, c: RGB, grow: number, drop: number): void => {
    const dx = l.bx - l.ax;
    const dz = l.bz - l.az;
    const len = Math.hypot(dx, dz) || 1;
    const px = -dz / len;
    const pz = dx / len;
    const ya = world.heightAt(l.ax, l.az) + 10;
    const yb = world.heightAt(l.bx, l.bz) + 10;
    const arch = 12 + len * 0.1;
    // the arrowhead takes the last stretch
    const head = Math.min(len * 0.4, w * 2.6);
    const t1 = 1 - head / len;
    const at = (t: number): [number, number, number] => {
      const x = l.ax + dx * t;
      const z = l.az + dz * t;
      // over a ridge the band rides up with the ground
      return [x, Math.max(world.heightAt(x, z) + 10, ya + (yb - ya) * t + arch * 4 * t * (1 - t)) - drop, z];
    };
    let prev = -1;
    for (let i = 0; i <= SEG; i++) {
      const t = (i / SEG) * t1;
      const p = at(t);
      // it starts slim and fills out toward where it is going
      const hw = (w / 2) * (0.5 + 0.5 * (t / t1)) + grow;
      const a = put(p[0] + px * hw, p[1], p[2] + pz * hw, c);
      put(p[0] - px * hw, p[1], p[2] - pz * hw, c);
      if (prev >= 0) {
        tri(prev, prev + 1, a);
        tri(prev + 1, a + 1, a);
      }
      prev = a;
    }
    const p = at(t1);
    const tip = at(Math.min(1, 1 + grow / len));
    const hw = w * 1.15 + grow * 1.6;
    const a = put(p[0] + px * hw - (dx / len) * grow, p[1], p[2] + pz * hw - (dz / len) * grow, c);
    put(p[0] - px * hw - (dx / len) * grow, p[1], p[2] - pz * hw - (dz / len) * grow, c);
    put(tip[0] + (dx / len) * grow, tip[1], tip[2] + (dz / len) * grow, c);
    tri(a, a + 1, a + 2);
  };

  /** A ring lying on the ground round a place. */
  const ring = (x: number, z: number, r: number, c: RGB, grow: number, lift: number): void => {
    const first = v;
    for (let i = 0; i < RING; i++) {
      const a = (i / RING) * Math.PI * 2;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      const r0 = r * 0.66 - grow;
      const r1 = r + grow;
      put(x + cx * r0, world.heightAt(x + cx * r0, z + cz * r0) + lift, z + cz * r0, c);
      put(x + cx * r1, world.heightAt(x + cx * r1, z + cz * r1) + lift, z + cz * r1, c);
    }
    for (let i = 0; i < RING; i++) {
      const a = first + i * 2;
      const b = first + ((i + 1) % RING) * 2;
      tri(a, a + 1, b);
      tri(a + 1, b + 1, b);
    }
  };

  return {
    group,
    set(lines, spots, scale = 1) {
      v = 0;
      q = 0;
      const most = Math.max(1, ...lines.map((l) => l.n));
      const mostSpot = Math.max(1, ...spots.map((s) => s.n));
      // the rings first, so the bands pass over them; the thin bands first, so the wide ones lie on top
      for (const s of spots.slice(0, MAX_SPOTS)) {
        const r = (12 + 24 * Math.sqrt(s.n / mostSpot)) * (0.45 + 0.55 * scale);
        ring(s.x, s.z, r, RIM, 1.6 * scale, 2.2);
        ring(s.x, s.z, r, rgb(s.tint), 0, 3);
      }
      for (const l of lines.slice(0, MAX_LINES).reverse()) {
        const w = (5 + 21 * Math.sqrt(l.n / most)) * scale;
        band(l, w, RIM, 1.5 * scale, 0.9);
        band(l, w, rgb(l.tint), 0, 0);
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
