import * as THREE from 'three/webgpu';
import { World } from '../gen/terrain';
import { ROAD_HALF } from '../sim/resort';
import { MeshBuilder, V3, rgb } from './meshBuilder';

/**
 * The valley road: a strip of ploughed tarmac laid on the ground. In winter the plough leaves a
 * bank of snow either side of it; in summer there is a gravel shoulder and nothing more.
 */
export interface Road {
  group: THREE.Group;
  /** the drive from the road to a car park, or none */
  /** the roads in from the valley road: one to each car park, along its line where it has one */
  setSpurs(list: { x: number; z: number; r: number; line?: number[] }[], stamp?: number): void;
  /** banks of ploughed snow, or the summer's shoulder */
  setSummer(on: boolean): void;
}

interface Strip {
  tarmac: THREE.Mesh;
  banks: THREE.Mesh;
  verge: THREE.Mesh;
}

/** Does a piste lie over this spot? (A road goes under a piste: cars and skiers do not meet.) */
function underPiste(world: World, x: number, z: number): boolean {
  const i = Math.round((x + world.size / 2) / world.cell);
  const j = Math.round((z + world.size / 2) / world.cell);
  if (i < 0 || j < 0 || i >= world.grid || j >= world.grid) return false;
  return world.pisteCover[j * world.grid + i] > 0.5;
}

/**
 * A strip of road along a line of x,z points, laid on the ground. With `dive` it goes under any
 * piste in its way: nothing is drawn there, and a concrete mouth stands where it goes in and out.
 */
function strip(world: World, r: number[], half: number, material: THREE.Material, dive = false): Strip {
  const n = r.length / 2;
  const tb = new MeshBuilder();
  const bb = new MeshBuilder();
  const vb = new MeshBuilder();
  const tar = rgb('#4b4e54');
  const worn = rgb('#585b61');
  const bank = rgb('#8d8778');
  const gravel = rgb('#8f8873');
  const up: V3 = [0, 1, 0];
  /** a point of the cross-section: `o` metres to the left of the middle line, lifted off the ground */
  const at = (i: number, o: number, lift: number): V3 => {
    const a = Math.max(0, i - 1);
    const c = Math.min(n - 1, i + 1);
    let tx = r[c * 2] - r[a * 2];
    let tz = r[c * 2 + 1] - r[a * 2 + 1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    const x = r[i * 2] - tz * o;
    const z = r[i * 2 + 1] + tx * o;
    // the carriageway is level across: it takes its height from the middle line
    return [x, (Math.abs(o) <= half ? world.heightAt(r[i * 2], r[i * 2 + 1]) : Math.max(world.heightAt(x, z), world.heightAt(r[i * 2], r[i * 2 + 1]) - 0.3)) + lift, z];
  };
  const concrete = rgb('#9a978f');
  const dark = rgb('#1b1d21');
  /** the mouth of the underpass at point i, facing back along the road (`dir` -1) or on along it (+1) */
  const mouth = (i: number, dir: number): void => {
    const a = Math.max(0, i - 1);
    const c = Math.min(n - 1, i + 1);
    let tx = r[c * 2] - r[a * 2];
    let tz = r[c * 2 + 1] - r[a * 2 + 1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    const x = r[i * 2];
    const z = r[i * 2 + 1];
    const y = world.heightAt(x, z);
    const w = half + 1.4;
    const p = (o: number, h: number, back: number): V3 => [x - tz * o + tx * back, y + h, z + tx * o + tz * back];
    const out: V3 = [-tx * dir, 0, -tz * dir];
    // two piers, a lintel, and the dark of the tunnel between them
    const wall = (o0: number, o1: number, h0: number, h1: number, col: typeof dark, back: number) => {
      const q: [V3, V3, V3, V3] = [p(o0, h0, back), p(o1, h0, back), p(o1, h1, back), p(o0, h1, back)];
      if (dir > 0) tb.quad(q[1], q[0], q[3], q[2], col, out, 0);
      else tb.quad(q[0], q[1], q[2], q[3], col, out, 0);
    };
    wall(-w, -w + 1.1, 0, 5.2, concrete, 0);
    wall(w - 1.1, w, 0, 5.2, concrete, 0);
    wall(-w, w, 4.3, 5.2, concrete, 0);
    wall(-w + 1.1, w - 1.1, 0.3, 4.3, dark, dir * 0.4);
    // (a lid of earth behind it, so that the mouth does not stand as a bare wall on level ground)
    tb.quad(p(-w, 5.2, 0), p(w, 5.2, 0), p(w, 0.4, dir * 9), p(-w, 0.4, dir * 9), concrete, up, 1);
  };
  const hidden = (i: number): boolean => dive && underPiste(world, (r[i * 2] + r[i * 2 + 2]) / 2, (r[i * 2 + 1] + r[i * 2 + 3]) / 2);
  for (let i = 0; i + 1 < n; i++) {
    if (hidden(i)) {
      if (i > 0 && !hidden(i - 1)) mouth(i, 1);
      if (i + 2 < n && !hidden(i + 1)) mouth(i + 1, -1);
      continue;
    }
    const lanes: [number, number, number, number][] = [
      [-half, 0.32, 0, 0.32],
      [0, 0.32, half, 0.32],
    ];
    for (const [o0, l0, o1, l1] of lanes) tb.quad(at(i, o0, l0), at(i + 1, o0, l0), at(i + 1, o1, l1), at(i, o1, l1), i % 2 ? tar : worn, up, 0.05);
    for (const s of [-1, 1]) {
      // the banks the plough leaves (wound so that both face the sky)
      const wind = (a: V3, b: V3, c: V3, d: V3, col: typeof bank, into: MeshBuilder, snow: number) => (s < 0 ? into.quad(b, a, d, c, col, up, snow) : into.quad(a, b, c, d, col, up, snow));
      wind(at(i, s * half, 0.32), at(i + 1, s * half, 0.32), at(i + 1, s * (half + 1.3), 0.95), at(i, s * (half + 1.3), 0.95), bank, bb, 1);
      wind(at(i, s * (half + 1.3), 0.95), at(i + 1, s * (half + 1.3), 0.95), at(i + 1, s * (half + 3.4), 0.05), at(i, s * (half + 3.4), 0.05), bank, bb, 1);
      // summer: a shoulder of gravel that falls to the grass
      wind(at(i, s * half, 0.32), at(i + 1, s * half, 0.32), at(i + 1, s * (half + 1.5), 0.06), at(i, s * (half + 1.5), 0.06), gravel, vb, 0);
    }
  }
  const mesh = (b: MeshBuilder): THREE.Mesh => {
    const m = new THREE.Mesh(b.build(), material);
    m.castShadow = false;
    m.receiveShadow = true;
    m.frustumCulled = false;
    return m;
  };
  return { tarmac: mesh(tb), banks: mesh(bb), verge: mesh(vb) };
}

export function createRoad(world: World, material: THREE.Material): Road | null {
  const r = world.road;
  if (r.length < 8) return null;
  const group = new THREE.Group();
  const main = strip(world, r, ROAD_HALF, material);
  group.add(main.tarmac, main.banks, main.verge);
  let spurs: Strip[] = [];
  let key = '';
  let summer = false;
  const show = (s: Strip) => {
    s.banks.visible = !summer;
    s.verge.visible = summer;
  };
  show(main);
  return {
    group,
    setSummer(on) {
      if (on === summer) return;
      summer = on;
      show(main);
      for (const s of spurs) show(s);
    },
    setSpurs(list, stamp = 0) {
      const k = `${stamp};` + list.map((to) => `${Math.round(to.x)},${Math.round(to.z)}${to.line ? `:${to.line.length}:${Math.round(to.line[0])},${Math.round(to.line[1])},${Math.round(to.line[to.line.length >> 2 << 1])}` : ''}`).join(';');
      if (k === key) return;
      key = k;
      for (const spur of spurs) {
        for (const m of [spur.tarmac, spur.banks, spur.verge]) {
          group.remove(m);
          m.geometry.dispose();
        }
      }
      spurs = [];
      for (const to of list) {
        if (to.line && to.line.length >= 4) {
          // along the way it was laid, and on into the lot
          const line = to.line.slice();
          const ex = line[line.length - 2];
          const ez = line[line.length - 1];
          const d = Math.hypot(to.x - ex, to.z - ez);
          const into = d - to.r * 0.55;
          for (let q = 1; q * 6 <= into; q++) line.push(ex + ((to.x - ex) * q * 6) / d, ez + ((to.z - ez) * q * 6) / d);
          const spur = strip(world, line, 3.2, material, true);
          show(spur);
          group.add(spur.tarmac, spur.banks, spur.verge);
          spurs.push(spur);
          continue;
        }
        // from the nearest point of the road straight to the edge of the lot
        let bx = r[0];
        let bz = r[1];
        let bd = Infinity;
        for (let q = 0; q < r.length; q += 2) {
          const d = Math.hypot(r[q] - to.x, r[q + 1] - to.z);
          if (d < bd) {
            bd = d;
            bx = r[q];
            bz = r[q + 1];
          }
        }
        const len = bd - to.r * 0.55;
        if (len < 8 || bd > 400) continue;
        const line: number[] = [];
        const steps = Math.max(2, Math.ceil(len / 6));
        for (let q = 0; q <= steps; q++) line.push(bx + ((to.x - bx) / bd) * len * (q / steps), bz + ((to.z - bz) / bd) * len * (q / steps));
        const spur = strip(world, line, 3.2, material);
        show(spur);
        group.add(spur.tarmac, spur.banks, spur.verge);
        spurs.push(spur);
      }
    },
  };
}
